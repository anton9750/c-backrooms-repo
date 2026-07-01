#!/usr/bin/env node
/**
 * setup.js
 * Generates the full "Poolrooms" C++/OpenGL project folder structure
 * (CMakeLists.txt, src/, shaders/) in the current directory.
 *
 * This is a maze-of-rooms flooded pool facility: a randomized-DFS layout of
 * interconnected rooms (variable pool depth, some deliberately too shallow,
 * with slides), flickering ceiling light panels that cast real point light
 * falloff, footstep/static/ambient audio synthesized at runtime (no sound
 * assets), wall collision, and an objective: reach the warm light at the
 * far end of the facility.
 *
 * Regenerate this file after editing src/ or shaders/ by hand with:
 *   node regen-setup.js
 *
 * Usage:
 *   npm install
 *   node setup.js
 *   npm run build
 *   npm run start
 */
const fs = require('fs');
const path = require('path');

const FILES = {
  "src/main.cpp": `// Poolrooms (liminal flooded pool facility) renderer.
// Controls: WASD = move, mouse = look, SHIFT = move faster, Space/Ctrl = up/down, ESC = quit.
// Objective: find your way through the maze of interconnected pool rooms to
// the warm glowing exit light at the far end of the facility.
#include "gl_core.h"
#define GLFW_INCLUDE_NONE
#include <GLFW/glfw3.h>
#include <glm/glm.hpp>
#include <glm/gtc/matrix_transform.hpp>
#include <glm/gtc/type_ptr.hpp>
#include "shader.h"
#include "geom.h"
#include "maze.h"
#include "audio.h"

#include <vector>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <iostream>

static int SCR_W = 1600, SCR_H = 900;

// ----------------------------------------------------------------------------
// Camera (free-fly, with horizontal collision against maze walls)
struct Camera {
    glm::vec3 pos = glm::vec3(1.2f, 1.6f, 4.0f);
    float yaw = -100.0f, pitch = -5.0f;
    glm::vec3 front() const {
        glm::vec3 f;
        f.x = cos(glm::radians(yaw)) * cos(glm::radians(pitch));
        f.y = sin(glm::radians(pitch));
        f.z = sin(glm::radians(yaw)) * cos(glm::radians(pitch));
        return glm::normalize(f);
    }
    glm::vec3 right() const { return glm::normalize(glm::cross(front(), glm::vec3(0,1,0))); }
    glm::mat4 view() const { return glm::lookAt(pos, pos + front(), glm::vec3(0,1,0)); }
};

static Camera cam;
static double lastX = SCR_W/2.0, lastY = SCR_H/2.0;
static bool firstMouse = true;

static void mouseCallback(GLFWwindow*, double xpos, double ypos) {
    if (firstMouse) { lastX = xpos; lastY = ypos; firstMouse = false; }
    double dx = xpos - lastX, dy = lastY - ypos;
    lastX = xpos; lastY = ypos;
    float sens = 0.1f;
    cam.yaw += (float)dx * sens;
    cam.pitch += (float)dy * sens;
    cam.pitch = glm::clamp(cam.pitch, -89.0f, 89.0f);
}

static void framebufferSizeCallback(GLFWwindow*, int w, int h) {
    SCR_W = w; SCR_H = h;
    glViewport(0, 0, w, h);
}

// Circle-vs-segment push-out collision against every solid wall. The maze is
// modest in size so brute-forcing all segments each frame is cheap.
static glm::vec2 resolveCollision(glm::vec2 pos, const std::vector<WallSeg>& walls, float radius) {
    for (int pass = 0; pass < 3; pass++) {
        for (const auto& w : walls) {
            glm::vec2 ab = w.b - w.a;
            float len2 = glm::dot(ab, ab);
            float t = len2 > 0.0001f ? glm::dot(pos - w.a, ab) / len2 : 0.0f;
            t = glm::clamp(t, 0.0f, 1.0f);
            glm::vec2 closest = w.a + ab * t;
            glm::vec2 diff = pos - closest;
            float d = glm::length(diff);
            if (d < radius && d > 0.0001f) pos += diff / d * (radius - d);
        }
    }
    return pos;
}

// Per-panel flicker: mostly-steady fluorescent hum with occasional dark glitches.
static float panelFlicker(float seed, float t) {
    float base = 0.85f + 0.15f * sinf(t * 1.3f + seed * 7.0f);
    float glitch = sinf(t * 37.0f + seed * 13.0f);
    if (glitch > 0.965f) base *= 0.12f;
    return base;
}

// Picks the nearest few light panels to \`camPos\` and uploads them into prog's
// uLightPos[]/uLightColor[]/uNumLights uniforms.
static void setLightUniforms(GLuint prog, const MazeResult& maze, const std::vector<float>& flicker, const glm::vec3& camPos) {
    struct DL { float d; int i; };
    std::vector<DL> dl;
    dl.reserve(maze.lights.size());
    for (int i = 0; i < (int)maze.lights.size(); i++)
        dl.push_back({ glm::distance(camPos, maze.lights[i].pos), i });
    std::sort(dl.begin(), dl.end(), [](const DL& a, const DL& b) { return a.d < b.d; });
    int n = std::min((int)dl.size(), 6);
    glUniform1i(glGetUniformLocation(prog, "uNumLights"), n);
    char buf[32];
    for (int k = 0; k < n; k++) {
        int i = dl[k].i;
        const LightPanel& lp = maze.lights[i];
        glm::vec3 c = lp.color * flicker[i];
        snprintf(buf, sizeof(buf), "uLightPos[%d]", k);
        glUniform3f(glGetUniformLocation(prog, buf), lp.pos.x, lp.pos.y, lp.pos.z);
        snprintf(buf, sizeof(buf), "uLightColor[%d]", k);
        glUniform3f(glGetUniformLocation(prog, buf), c.x, c.y, c.z);
    }
}

// ----------------------------------------------------------------------------
// Render target helper (color + depth)
struct RenderTarget {
    GLuint fbo = 0, colorTex = 0, depthRb = 0;
    int w, h;
    void init(int width, int height) {
        w = width; h = height;
        glGenFramebuffers(1, &fbo);
        glBindFramebuffer(GL_FRAMEBUFFER, fbo);

        glGenTextures(1, &colorTex);
        glBindTexture(GL_TEXTURE_2D, colorTex);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGB, w, h, 0, GL_RGB, GL_UNSIGNED_BYTE, nullptr);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, colorTex, 0);

        glGenRenderbuffers(1, &depthRb);
        glBindRenderbuffer(GL_RENDERBUFFER, depthRb);
        glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH_COMPONENT24, w, h);
        glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_RENDERBUFFER, depthRb);

        if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE)
            std::cerr << "Render target incomplete!" << std::endl;
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
    }
    void bind() const { glBindFramebuffer(GL_FRAMEBUFFER, fbo); glViewport(0,0,w,h); }
};

// ----------------------------------------------------------------------------
int main() {
    if (!glfwInit()) { std::cerr << "GLFW init failed\\n"; return -1; }
    glfwWindowHint(GLFW_CONTEXT_VERSION_MAJOR, 3);
    glfwWindowHint(GLFW_CONTEXT_VERSION_MINOR, 3);
    glfwWindowHint(GLFW_OPENGL_PROFILE, GLFW_OPENGL_CORE_PROFILE);
#ifdef __APPLE__
    glfwWindowHint(GLFW_OPENGL_FORWARD_COMPAT, GL_TRUE);
#endif
    glfwWindowHint(GLFW_SAMPLES, 4);

    GLFWwindow* window = glfwCreateWindow(SCR_W, SCR_H, "Poolrooms - find your way to the light", nullptr, nullptr);
    if (!window) { std::cerr << "Window creation failed\\n"; glfwTerminate(); return -1; }
    glfwMakeContextCurrent(window);
    glfwSetInputMode(window, GLFW_CURSOR, GLFW_CURSOR_DISABLED);
    glfwSetCursorPosCallback(window, mouseCallback);
    glfwSetFramebufferSizeCallback(window, framebufferSizeCallback);

    load_gl_functions();
    glEnable(GL_DEPTH_TEST);
    glEnable(GL_MULTISAMPLE);

    GLuint tileProg  = loadProgram("shaders/tile.vert", "shaders/tile.frag");
    GLuint waterProg = loadProgram("shaders/water.vert", "shaders/water.frag");
    GLuint unlitProg = loadProgram("shaders/unlit.vert", "shaders/unlit.frag");

    // ---------------- Geometry: maze of interconnected pool rooms ----------------
    const int MAZE_N = 5;         // 5x5 grid of rooms => a genuinely large facility
    const float ROOM_SIZE = 11.0f;
    MazeResult maze = buildMaze(MAZE_N, ROOM_SIZE);
    const float H = maze.ceilingH;
    (void)H;

    Mesh shellMesh; shellMesh.upload(maze.shellV, maze.shellI);
    Mesh waterMesh; waterMesh.upload(maze.waterV, maze.waterI);

    cam.pos = maze.startPos;
    cam.yaw = maze.startYaw;
    cam.pitch = -5.0f;

    std::cout << "\\n=== POOLROOMS FACILITY ===\\n"
              << "A maze of flooded pool rooms. Some pools run deep; some are\\n"
              << "too shallow to be anything but sad. Follow the light panels\\n"
              << "and find your way to the warm glow at the far end.\\n"
              << "WASD move, mouse look, SHIFT run, ESC quit.\\n\\n";

    // Reusable unit ceiling-panel quad (XZ plane, facing down), scaled/positioned per light
    std::vector<Vertex> panelV; std::vector<unsigned> panelI;
    {
        panelV.push_back({{-0.5f,0,-0.5f},{0,-1,0},{0,0}});
        panelV.push_back({{ 0.5f,0,-0.5f},{0,-1,0},{1,0}});
        panelV.push_back({{ 0.5f,0, 0.5f},{0,-1,0},{1,1}});
        panelV.push_back({{-0.5f,0, 0.5f},{0,-1,0},{0,1}});
        panelI = {0,2,1, 0,3,2};
    }
    Mesh panelMesh; panelMesh.upload(panelV, panelI);

    // NOTICE sign near the start, a callback to the original corridor's prop
    std::vector<Vertex> signV; std::vector<unsigned> signI;
    {
        float sx = maze.startPos.x - 1.4f;
        float sy0 = 1.0f, sy1 = 2.0f;
        float sz0 = maze.startPos.z + 0.6f, sz1 = maze.startPos.z - 0.4f;
        signV.push_back({{sx, sy0, sz0}, {1,0,0}, {0,0}});
        signV.push_back({{sx, sy0, sz1}, {1,0,0}, {1,0}});
        signV.push_back({{sx, sy1, sz1}, {1,0,0}, {1,1}});
        signV.push_back({{sx, sy1, sz0}, {1,0,0}, {0,1}});
        signI = {0,2,1, 0,3,2};
    }
    Mesh signMesh; signMesh.upload(signV, signI);

    // ---------------- Reflection / refraction render targets ----------------
    RenderTarget reflTarget, refrTarget;
    reflTarget.init(1024, 576);
    refrTarget.init(1024, 576);

    glm::vec3 lightDir = glm::normalize(glm::vec3(-0.4f, -1.0f, -0.3f));
    glm::vec3 fogColor(0.07f, 0.08f, 0.10f);   // dark, creepy, "alone in a big facility"
    glm::vec3 tileColor(0.80f, 0.84f, 0.87f);
    glm::vec3 waterColor(0.03f, 0.10f, 0.14f); // dark water pools
    glm::vec3 deepColor(0.01f, 0.03f, 0.06f);
    float ambientLevel = 0.16f;                // dim base lighting; panels do the rest

    std::vector<float> flicker(maze.lights.size(), 1.0f);

    auto drawShellAndProps = [&](GLuint prog, const glm::mat4& view, const glm::mat4& proj) {
        glUseProgram(prog);
        glUniformMatrix4fv(glGetUniformLocation(prog,"uView"),1,GL_FALSE,glm::value_ptr(view));
        glUniformMatrix4fv(glGetUniformLocation(prog,"uProj"),1,GL_FALSE,glm::value_ptr(proj));
        glUniform3f(glGetUniformLocation(prog,"uViewPos"), cam.pos.x, cam.pos.y, cam.pos.z);
        glUniform3f(glGetUniformLocation(prog,"uLightDir"), lightDir.x, lightDir.y, lightDir.z);
        glUniform3f(glGetUniformLocation(prog,"uBaseColor"), tileColor.x, tileColor.y, tileColor.z);
        glUniform1f(glGetUniformLocation(prog,"uTileScale"), 2.2f);
        glUniform1f(glGetUniformLocation(prog,"uGroutWidth"), 0.06f);
        glUniform3f(glGetUniformLocation(prog,"uFogColor"), fogColor.x, fogColor.y, fogColor.z);
        glUniform1f(glGetUniformLocation(prog,"uFogDensity"), 0.05f);
        glUniform1f(glGetUniformLocation(prog,"uAmbient"), ambientLevel);
        setLightUniforms(prog, maze, flicker, cam.pos);
        glm::mat4 model(1.0f);
        glUniformMatrix4fv(glGetUniformLocation(prog,"uModel"),1,GL_FALSE,glm::value_ptr(model));
        shellMesh.draw();
    };

    auto drawUnlitProps = [&](const glm::mat4& view, const glm::mat4& proj) {
        glUseProgram(unlitProg);
        glUniformMatrix4fv(glGetUniformLocation(unlitProg,"uView"),1,GL_FALSE,glm::value_ptr(view));
        glUniformMatrix4fv(glGetUniformLocation(unlitProg,"uProj"),1,GL_FALSE,glm::value_ptr(proj));

        glUniform1i(glGetUniformLocation(unlitProg,"uMode"), 0);
        for (size_t i = 0; i < maze.lights.size(); i++) {
            const LightPanel& lp = maze.lights[i];
            float sizeXZ = lp.isExit ? 3.4f : 2.6f;
            glm::mat4 model = glm::translate(glm::mat4(1.0f), lp.pos) * glm::scale(glm::mat4(1.0f), glm::vec3(sizeXZ, 1.0f, sizeXZ));
            glUniformMatrix4fv(glGetUniformLocation(unlitProg,"uModel"),1,GL_FALSE,glm::value_ptr(model));
            float f = flicker[i] * (lp.isExit ? 1.4f : 1.0f);
            glm::vec3 c = lp.color * f;
            glUniform3f(glGetUniformLocation(unlitProg,"uColor"), c.x, c.y, c.z);
            panelMesh.draw();
        }

        glm::mat4 identity(1.0f);
        glUniformMatrix4fv(glGetUniformLocation(unlitProg,"uModel"),1,GL_FALSE,glm::value_ptr(identity));
        glUniform1i(glGetUniformLocation(unlitProg,"uMode"), 1);
        glUniform3f(glGetUniformLocation(unlitProg,"uColor"), 1.0f, 1.0f, 1.0f);
        signMesh.draw();
    };

    AudioEngine audio;
    audio.init();

    float lastFrame = 0.0f;
    float strideAccum = 0.0f;
    float strideThreshold = 1.05f;
    bool reachedExit = false;

    while (!glfwWindowShouldClose(window)) {
        float t = (float)glfwGetTime();
        float dt = t - lastFrame; lastFrame = t;
        if (dt > 0.1f) dt = 0.1f; // clamp huge stalls (alt-tab etc.)

        for (size_t i = 0; i < maze.lights.size(); i++)
            flicker[i] = maze.lights[i].isExit ? (0.9f + 0.1f * sinf(t * 0.7f)) : panelFlicker(maze.lights[i].flickerSeed, t);

        if (glfwGetKey(window, GLFW_KEY_ESCAPE) == GLFW_PRESS) glfwSetWindowShouldClose(window, true);
        float speed = (glfwGetKey(window, GLFW_KEY_LEFT_SHIFT) == GLFW_PRESS ? 6.0f : 2.5f) * dt;

        glm::vec2 moveDelta(0.0f);
        if (glfwGetKey(window, GLFW_KEY_W) == GLFW_PRESS) moveDelta += glm::vec2(cam.front().x, cam.front().z) * speed;
        if (glfwGetKey(window, GLFW_KEY_S) == GLFW_PRESS) moveDelta -= glm::vec2(cam.front().x, cam.front().z) * speed;
        if (glfwGetKey(window, GLFW_KEY_A) == GLFW_PRESS) moveDelta -= glm::vec2(cam.right().x, cam.right().z) * speed;
        if (glfwGetKey(window, GLFW_KEY_D) == GLFW_PRESS) moveDelta += glm::vec2(cam.right().x, cam.right().z) * speed;
        if (glfwGetKey(window, GLFW_KEY_SPACE) == GLFW_PRESS) cam.pos.y += speed;
        if (glfwGetKey(window, GLFW_KEY_LEFT_CONTROL) == GLFW_PRESS) cam.pos.y -= speed;

        if (glm::length(moveDelta) > 0.0f) {
            glm::vec2 wish = glm::vec2(cam.pos.x, cam.pos.z) + moveDelta;
            glm::vec2 resolved = resolveCollision(wish, maze.walls, 0.35f);
            cam.pos.x = resolved.x; cam.pos.z = resolved.y;

            strideAccum += glm::length(moveDelta);
            if (strideAccum >= strideThreshold) {
                strideAccum = 0.0f;
                strideThreshold = 0.95f + 0.25f * ((float)(rand() % 100) / 100.0f);
                audio.triggerFootstep();
            }
        }

        // Static hiss gets louder the closer you are to a light panel.
        float minLightDist = 1e9f;
        for (const auto& lp : maze.lights) minLightDist = std::min(minLightDist, glm::distance(cam.pos, lp.pos));
        audio.setStaticLevel(glm::clamp(1.0f - minLightDist / 4.5f, 0.0f, 1.0f));
        audio.setAmbientLevel(0.28f);

        if (!reachedExit) {
            float distToExit = glm::distance(glm::vec2(cam.pos.x, cam.pos.z), glm::vec2(maze.exitPos.x, maze.exitPos.z));
            if (distToExit < maze.exitRadius) {
                reachedExit = true;
                glfwSetWindowTitle(window, "Poolrooms - OBJECTIVE COMPLETE");
                std::cout << "\\n=== OBJECTIVE COMPLETE ===\\nYou made it to the light at the far end of the facility.\\n\\n";
            }
        }

        glm::mat4 proj = glm::perspective(glm::radians(75.0f), (float)SCR_W/(float)SCR_H, 0.05f, 200.0f);
        glm::mat4 view = cam.view();

        // ---- 1. Reflection pass: mirror camera across water plane y=0 ----
        {
            Camera mirrored = cam;
            mirrored.pos.y = -cam.pos.y;
            mirrored.pitch = -cam.pitch;
            glm::mat4 rView = mirrored.view();
            reflTarget.bind();
            glClearColor(fogColor.r, fogColor.g, fogColor.b, 1.0f);
            glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
            drawShellAndProps(tileProg, rView, proj);
            drawUnlitProps(rView, proj);
        }

        // ---- 2. Refraction pass: normal camera, underwater-tinted scene ----
        {
            refrTarget.bind();
            glClearColor(deepColor.r, deepColor.g, deepColor.b, 1.0f);
            glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
            drawShellAndProps(tileProg, view, proj);
            drawUnlitProps(view, proj);
        }

        // ---- 3. Main pass ----
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
        glViewport(0, 0, SCR_W, SCR_H);
        glClearColor(fogColor.r, fogColor.g, fogColor.b, 1.0f);
        glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);

        drawShellAndProps(tileProg, view, proj);
        drawUnlitProps(view, proj);

        glUseProgram(waterProg);
        glm::mat4 model(1.0f);
        glUniformMatrix4fv(glGetUniformLocation(waterProg,"uModel"),1,GL_FALSE,glm::value_ptr(model));
        glUniformMatrix4fv(glGetUniformLocation(waterProg,"uView"),1,GL_FALSE,glm::value_ptr(view));
        glUniformMatrix4fv(glGetUniformLocation(waterProg,"uProj"),1,GL_FALSE,glm::value_ptr(proj));
        glUniform1f(glGetUniformLocation(waterProg,"uTime"), t);
        glUniform3f(glGetUniformLocation(waterProg,"uViewPos"), cam.pos.x, cam.pos.y, cam.pos.z);
        glUniform3f(glGetUniformLocation(waterProg,"uLightDir"), lightDir.x, lightDir.y, lightDir.z);
        glUniform3f(glGetUniformLocation(waterProg,"uWaterColor"), waterColor.x, waterColor.y, waterColor.z);
        glUniform3f(glGetUniformLocation(waterProg,"uDeepColor"), deepColor.x, deepColor.y, deepColor.z);

        glActiveTexture(GL_TEXTURE0);
        glBindTexture(GL_TEXTURE_2D, reflTarget.colorTex);
        glUniform1i(glGetUniformLocation(waterProg,"uReflectionTex"), 0);
        glActiveTexture(GL_TEXTURE1);
        glBindTexture(GL_TEXTURE_2D, refrTarget.colorTex);
        glUniform1i(glGetUniformLocation(waterProg,"uRefractionTex"), 1);

        glEnable(GL_BLEND);
        waterMesh.draw();
        glDisable(GL_BLEND);

        glfwSwapBuffers(window);
        glfwPollEvents();
    }

    audio.shutdown();
    glfwTerminate();
    return 0;
}
`,

  "src/geom.h": `// geom.h - shared vertex/mesh/quad helpers used by both main.cpp and maze.h.
#pragma once
#include "gl_core.h"
#include <glm/glm.hpp>
#include <vector>
#include <cstddef>

struct Vertex { glm::vec3 pos; glm::vec3 normal; glm::vec2 uv; };

struct Mesh {
    GLuint vao = 0, vbo = 0, ebo = 0;
    GLsizei indexCount = 0;
    void upload(const std::vector<Vertex>& verts, const std::vector<unsigned>& idx) {
        indexCount = (GLsizei)idx.size();
        glGenVertexArrays(1, &vao);
        glGenBuffers(1, &vbo);
        glGenBuffers(1, &ebo);
        glBindVertexArray(vao);
        glBindBuffer(GL_ARRAY_BUFFER, vbo);
        glBufferData(GL_ARRAY_BUFFER, verts.size() * sizeof(Vertex), verts.data(), GL_STATIC_DRAW);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ebo);
        glBufferData(GL_ELEMENT_ARRAY_BUFFER, idx.size() * sizeof(unsigned), idx.data(), GL_STATIC_DRAW);
        glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, sizeof(Vertex), (void*)0);
        glEnableVertexAttribArray(0);
        glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, sizeof(Vertex), (void*)offsetof(Vertex, normal));
        glEnableVertexAttribArray(1);
        glVertexAttribPointer(2, 2, GL_FLOAT, GL_FALSE, sizeof(Vertex), (void*)offsetof(Vertex, uv));
        glEnableVertexAttribArray(2);
        glBindVertexArray(0);
    }
    void draw() const {
        glBindVertexArray(vao);
        glDrawElements(GL_TRIANGLES, indexCount, GL_UNSIGNED_INT, nullptr);
        glBindVertexArray(0);
    }
};

// Appends a planar quad (a,b,c,d in order, CCW-ish) with per-edge-length UVs.
inline void addQuad(std::vector<Vertex>& v, std::vector<unsigned>& idx,
                     glm::vec3 a, glm::vec3 b, glm::vec3 c, glm::vec3 d, glm::vec3 n) {
    unsigned base = (unsigned)v.size();
    glm::vec2 uv0(0,0), uv1(glm::length(b-a),0), uv2(glm::length(b-a), glm::length(c-b)), uv3(0, glm::length(c-b));
    v.push_back({a, n, uv0});
    v.push_back({b, n, uv1});
    v.push_back({c, n, uv2});
    v.push_back({d, n, uv3});
    idx.push_back(base+0); idx.push_back(base+1); idx.push_back(base+2);
    idx.push_back(base+0); idx.push_back(base+2); idx.push_back(base+3);
}
`,

  "src/maze.h": `// maze.h - procedural "pool facility" maze: a grid of interconnected rooms,
// each with a tiled deck, a sunken pool (depth varies room-to-room, some
// deliberately too shallow), perimeter walls with door-gaps where rooms
// connect, a ceiling light panel or two, and occasional slides that dump
// into the shallow pools. Also emits simple 2D wall segments used for player
// collision, and picks a start room + a far-away exit room via BFS so there's
// an actual objective: get from one end of the facility to the other.
#pragma once
#include "geom.h"
#include <glm/glm.hpp>
#include <vector>
#include <random>
#include <algorithm>
#include <cstdint>

// A ceiling light panel: position, base tint, and a per-panel flicker seed
// (used both for the visual flicker and to drive the "static near lights"
// audio cue).
struct LightPanel {
    glm::vec3 pos;
    glm::vec3 color;
    float flickerSeed;
    bool isExit = false;
};

// A solid wall, as a 2D segment in the XZ plane (used for circle-vs-segment
// player collision; walls span the full room height so Y doesn't matter).
struct WallSeg { glm::vec2 a, b; };

struct MazeResult {
    std::vector<Vertex> shellV; std::vector<unsigned> shellI; // tile-shaded: deck, walls, ceiling, pool floors/drops, slides
    std::vector<Vertex> waterV; std::vector<unsigned> waterI; // merged water surface across every pool
    std::vector<LightPanel> lights;
    std::vector<WallSeg> walls;
    glm::vec3 startPos{0.0f};
    float startYaw = 0.0f;
    glm::vec3 exitPos{0.0f};
    float exitRadius = 1.6f;
    float ceilingH = 4.4f;
};

// ---- Randomized-DFS maze layout (recursive backtracker) -------------------
struct MazeLayout {
    int n;
    std::vector<uint8_t> openN, openS, openE, openW; // per-cell passage flags
    std::vector<uint8_t> visited;
    int idx(int x, int z) const { return z * n + x; }

    explicit MazeLayout(int n_) : n(n_) {
        openN.assign(n * n, 0); openS.assign(n * n, 0);
        openE.assign(n * n, 0); openW.assign(n * n, 0);
        visited.assign(n * n, 0);
    }

    void carve(std::mt19937& rng) {
        std::vector<int> stack;
        stack.push_back(0);
        visited[0] = 1;
        while (!stack.empty()) {
            int cur = stack.back();
            int cx = cur % n, cz = cur / n;
            int dirs[4]; int nd = 0;
            if (cz + 1 < n && !visited[idx(cx, cz + 1)]) dirs[nd++] = 0; // N (+z)
            if (cz - 1 >= 0 && !visited[idx(cx, cz - 1)]) dirs[nd++] = 1; // S (-z)
            if (cx + 1 < n && !visited[idx(cx + 1, cz)]) dirs[nd++] = 2; // E (+x)
            if (cx - 1 >= 0 && !visited[idx(cx - 1, cz)]) dirs[nd++] = 3; // W (-x)
            if (nd == 0) { stack.pop_back(); continue; }
            int d = dirs[rng() % nd];
            int nx = cx, nz = cz;
            if (d == 0) { openN[idx(cx, cz)] = 1; nz = cz + 1; openS[idx(nx, nz)] = 1; }
            if (d == 1) { openS[idx(cx, cz)] = 1; nz = cz - 1; openN[idx(nx, nz)] = 1; }
            if (d == 2) { openE[idx(cx, cz)] = 1; nx = cx + 1; openW[idx(nx, nz)] = 1; }
            if (d == 3) { openW[idx(cx, cz)] = 1; nx = cx - 1; openE[idx(nx, nz)] = 1; }
            visited[idx(nx, nz)] = 1;
            stack.push_back(idx(nx, nz));
        }
    }

    // BFS distance field from a cell; used to find the farthest room (the exit).
    int farthestFrom(int from) const {
        std::vector<int> dist(n * n, -1);
        std::vector<int> q; q.reserve(n * n);
        q.push_back(from); dist[from] = 0;
        size_t head = 0;
        while (head < q.size()) {
            int c = q[head++]; int cx = c % n, cz = c / n;
            auto push = [&](int nc) { if (dist[nc] < 0) { dist[nc] = dist[c] + 1; q.push_back(nc); } };
            if (openN[c] && cz + 1 < n) push(idx(cx, cz + 1));
            if (openS[c] && cz - 1 >= 0) push(idx(cx, cz - 1));
            if (openE[c] && cx + 1 < n) push(idx(cx + 1, cz));
            if (openW[c] && cx - 1 >= 0) push(idx(cx - 1, cz));
        }
        int best = from, bd = -1;
        for (int i = 0; i < n * n; i++) if (dist[i] > bd) { bd = dist[i]; best = i; }
        return best;
    }
};

// Builds the full facility. n = grid size (n x n rooms), roomSize = room footprint in world units.
inline MazeResult buildMaze(int n, float roomSize, unsigned seed = std::random_device{}()) {
    MazeResult out;
    std::mt19937 rng(seed);

    MazeLayout layout(n);
    layout.carve(rng);
    int startCell = 0;
    int endCell = layout.farthestFrom(startCell);

    const float H = out.ceilingH;
    const float deckMargin = 1.9f;     // deck width around each pool
    const float doorWidth = 3.2f;      // gap left in a wall where two rooms connect
    std::uniform_real_distribution<float> depthDist(0.35f, 1.55f);
    std::uniform_real_distribution<float> jitter(-1.0f, 1.0f);
    std::uniform_real_distribution<float> unit(0.0f, 1.0f);

    auto addWallWithGap = [&](glm::vec2 p0, glm::vec2 p1, bool hasGap) {
        // p0->p1 is the wall run; if hasGap, leave a doorWidth-wide hole centered on it.
        glm::vec3 n3(0, 0, 0);
        glm::vec2 dir = p1 - p0;
        float len = glm::length(dir);
        glm::vec2 nrm = glm::normalize(glm::vec2(-dir.y, dir.x)); // inward-ish normal
        n3 = glm::vec3(nrm.x, 0, nrm.y);
        if (!hasGap || len <= doorWidth + 0.4f) {
            addQuad(out.shellV, out.shellI,
                    {p0.x, H, p0.y}, {p1.x, H, p1.y}, {p1.x, 0, p1.y}, {p0.x, 0, p0.y}, n3);
            out.walls.push_back({p0, p1});
            return;
        }
        float half = (len - doorWidth) * 0.5f;
        glm::vec2 dn = dir / len;
        glm::vec2 aEnd = p0 + dn * half;
        glm::vec2 bStart = p1 - dn * half;
        addQuad(out.shellV, out.shellI, {p0.x,H,p0.y}, {aEnd.x,H,aEnd.y}, {aEnd.x,0,aEnd.y}, {p0.x,0,p0.y}, n3);
        addQuad(out.shellV, out.shellI, {bStart.x,H,bStart.y}, {p1.x,H,p1.y}, {p1.x,0,p1.y}, {bStart.x,0,bStart.y}, n3);
        out.walls.push_back({p0, aEnd});
        out.walls.push_back({bStart, p1});
    };

    int waterBase = 0;
    for (int cz = 0; cz < n; cz++) {
        for (int cx = 0; cx < n; cx++) {
            int c = layout.idx(cx, cz);
            float rx0 = cx * roomSize, rx1 = rx0 + roomSize;
            float rz0 = cz * roomSize, rz1 = rz0 + roomSize;
            float cxm = (rx0 + rx1) * 0.5f, czm = (rz0 + rz1) * 0.5f;

            bool shallow = (c != startCell && c != endCell && unit(rng) < 0.28f);
            float poolDepth = shallow ? 0.18f : depthDist(rng);

            float px0 = rx0 + deckMargin, px1 = rx1 - deckMargin;
            float pz0 = rz0 + deckMargin, pz1 = rz1 - deckMargin;

            // Deck floor (picture-frame around the pool), y = 0
            addQuad(out.shellV, out.shellI, {rx0,0,rz0}, {rx1,0,rz0}, {rx1,0,pz0}, {rx0,0,pz0}, {0,1,0}); // south strip
            addQuad(out.shellV, out.shellI, {rx0,0,pz1}, {rx1,0,pz1}, {rx1,0,rz1}, {rx0,0,rz1}, {0,1,0}); // north strip
            addQuad(out.shellV, out.shellI, {rx0,0,pz0}, {px0,0,pz0}, {px0,0,pz1}, {rx0,0,pz1}, {0,1,0}); // west strip
            addQuad(out.shellV, out.shellI, {px1,0,pz0}, {rx1,0,pz0}, {rx1,0,pz1}, {px1,0,pz1}, {0,1,0}); // east strip

            // Pool floor (sunken)
            addQuad(out.shellV, out.shellI, {px0,-poolDepth,pz0}, {px1,-poolDepth,pz0}, {px1,-poolDepth,pz1}, {px0,-poolDepth,pz1}, {0,1,0});
            // Pool drop walls (deck lip down to pool floor)
            addQuad(out.shellV, out.shellI, {px0,0,pz0}, {px1,0,pz0}, {px1,-poolDepth,pz0}, {px0,-poolDepth,pz0}, {0,0,1});
            addQuad(out.shellV, out.shellI, {px1,0,pz1}, {px0,0,pz1}, {px0,-poolDepth,pz1}, {px1,-poolDepth,pz1}, {0,0,-1});
            addQuad(out.shellV, out.shellI, {px0,0,pz1}, {px0,0,pz0}, {px0,-poolDepth,pz0}, {px0,-poolDepth,pz1}, {1,0,0});
            addQuad(out.shellV, out.shellI, {px1,0,pz0}, {px1,0,pz1}, {px1,-poolDepth,pz1}, {px1,-poolDepth,pz0}, {-1,0,0});

            // Ceiling
            addQuad(out.shellV, out.shellI, {rx0,H,rz0}, {rx1,H,rz0}, {rx1,H,rz1}, {rx0,H,rz1}, {0,-1,0});

            // Perimeter walls, with door gaps toward connected neighbors.
            // Each interior wall is shared by two rooms; only build it once
            // (from the South/West side of each cell) to avoid drawing the
            // same quad twice and z-fighting at every doorway. Outer-edge
            // cells additionally close off North/East, which have no
            // neighbor to have already drawn them.
            addWallWithGap({rx0,rz0}, {rx1,rz0}, layout.openS[c] != 0); // south
            addWallWithGap({rx0,rz1}, {rx0,rz0}, layout.openW[c] != 0); // west
            if (cz == n - 1) addWallWithGap({rx1,rz1}, {rx0,rz1}, false); // north (outer boundary only)
            if (cx == n - 1) addWallWithGap({rx1,rz0}, {rx1,rz1}, false); // east (outer boundary only)

            // A too-shallow slide dumping into the pool: melancholic little
            // ramp from the deck lip down into water you can't really slide into.
            if (shallow) {
                float rampHalf = 0.9f;
                float topZ = pz0, botZ = pz0 + 2.2f;
                addQuad(out.shellV, out.shellI,
                        {cxm-rampHalf, 0, topZ}, {cxm+rampHalf, 0, topZ},
                        {cxm+rampHalf, -poolDepth, botZ}, {cxm-rampHalf, -poolDepth, botZ}, {0,1,0});
            }

            // Water surface for this room's pool (merged into one big mesh)
            int segX = 8, segZ = 8;
            unsigned base = (unsigned)out.waterV.size();
            for (int j = 0; j <= segZ; j++)
                for (int i = 0; i <= segX; i++) {
                    float x = px0 + (px1 - px0) * (float)i / segX;
                    float z = pz0 + (pz1 - pz0) * (float)j / segZ;
                    out.waterV.push_back({ {x, 0.0f, z}, {0,1,0}, {x,z} });
                }
            for (int j = 0; j < segZ; j++)
                for (int i = 0; i < segX; i++) {
                    unsigned i0 = base + j*(segX+1)+i, i1 = i0+1, i2 = i0+segX+1, i3 = i2+1;
                    out.waterI.push_back(i0); out.waterI.push_back(i2); out.waterI.push_back(i1);
                    out.waterI.push_back(i1); out.waterI.push_back(i2); out.waterI.push_back(i3);
                }

            // Ceiling light panel(s) - offset from center so they don't all line up
            bool isExitRoom = (c == endCell);
            int panelCount = (unit(rng) < 0.35f || isExitRoom) ? 2 : 1;
            for (int p = 0; p < panelCount; p++) {
                LightPanel lp;
                lp.pos = glm::vec3(cxm + jitter(rng) * roomSize * 0.22f, H - 0.03f, czm + jitter(rng) * roomSize * 0.22f);
                lp.flickerSeed = unit(rng) * 1000.0f;
                lp.isExit = isExitRoom;
                lp.color = isExitRoom ? glm::vec3(1.9f, 1.5f, 0.85f) : glm::vec3(1.15f, 1.35f, 1.55f);
                out.lights.push_back(lp);
            }

            if (c == startCell) {
                out.startPos = glm::vec3(cxm, 1.65f, rz0 + deckMargin * 0.6f);
                out.startYaw = 90.0f; // face toward +z, into the facility
            }
            if (c == endCell) {
                out.exitPos = glm::vec3(cxm, 1.65f, czm);
            }
        }
    }
    (void)waterBase;
    return out;
}
`,

  "src/audio.h": `// audio.h - tiny procedural audio engine. No sound assets, no extra
// dependencies: footsteps, the electrical "static" buzz near light panels,
// and a low ambient hum are all synthesized sample-by-sample at runtime.
//
// Implemented on Windows via WinMM (waveOut*), which ships with the OS/SDK,
// keeping with this repo's "no manual library installation" philosophy. On
// other platforms this compiles to a no-op stub; see README for notes on
// wiring in ALSA/CoreAudio if you want sound there too.
#pragma once
#include <atomic>
#include <cmath>
#include <cstdint>
#include <vector>

#ifdef _WIN32
#include <windows.h>
#include <mmsystem.h>
#pragma comment(lib, "winmm.lib")
#endif

struct AudioEngine {
    static constexpr int SAMPLE_RATE = 22050;
    static const int NUM_BUFFERS = 4;
    static const int BUFFER_SAMPLES = 1024;

    std::atomic<float> staticLevel{0.0f};  // 0..1, proximity to nearest light panel
    std::atomic<float> ambientLevel{0.3f}; // 0..1, low ever-present hum
    std::atomic<int>   footstepTrigger{0}; // bumped by triggerFootstep()

    double phase = 0.0;
    double noiseState = 0.12345;
    double footstepEnv = 0.0;
    int lastFootstepTrigger = 0;

    float noise() {
        noiseState = std::fmod(noiseState * 16807.0, 2147483647.0);
        return (float)((noiseState / 2147483647.0) * 2.0 - 1.0);
    }

    // Fills \`n\` mono 16-bit samples. Platform-agnostic on purpose.
    void fillBuffer(int16_t* out, int n) {
        int want = footstepTrigger.load();
        if (want != lastFootstepTrigger) { lastFootstepTrigger = want; footstepEnv = 1.0; }
        float sLevel = staticLevel.load();
        float aLevel = ambientLevel.load();
        for (int i = 0; i < n; i++) {
            phase += 2.0 * 3.14159265358979 * 55.0 / SAMPLE_RATE; // low hum, ~55Hz
            float hum = (float)std::sin(phase) * 0.05f * aLevel;
            float hiss = noise() * 0.11f * sLevel;
            float step = 0.0f;
            if (footstepEnv > 0.0005) {
                step = noise() * (float)footstepEnv * 0.30f;
                footstepEnv *= 0.9975;
            }
            float mix = hum + hiss + step;
            if (mix > 1.0f) mix = 1.0f;
            if (mix < -1.0f) mix = -1.0f;
            out[i] = (int16_t)(mix * 32000.0f);
        }
    }

    void triggerFootstep() { footstepTrigger++; }
    void setStaticLevel(float v) { staticLevel = v; }
    void setAmbientLevel(float v) { ambientLevel = v; }

#ifdef _WIN32
    HWAVEOUT hwo = nullptr;
    WAVEHDR headers[NUM_BUFFERS];
    std::vector<int16_t> bufferData[NUM_BUFFERS];

    static void CALLBACK waveOutProc(HWAVEOUT hwoHandle, UINT uMsg, DWORD_PTR dwInstance, DWORD_PTR dwParam1, DWORD_PTR) {
        if (uMsg != WOM_DONE) return;
        AudioEngine* self = (AudioEngine*)dwInstance;
        WAVEHDR* hdr = (WAVEHDR*)dwParam1;
        self->fillBuffer((int16_t*)hdr->lpData, BUFFER_SAMPLES);
        waveOutWrite(hwoHandle, hdr, sizeof(WAVEHDR));
    }

    void init() {
        WAVEFORMATEX wfx{};
        wfx.wFormatTag = WAVE_FORMAT_PCM;
        wfx.nChannels = 1;
        wfx.nSamplesPerSec = SAMPLE_RATE;
        wfx.wBitsPerSample = 16;
        wfx.nBlockAlign = (WORD)(wfx.nChannels * wfx.wBitsPerSample / 8);
        wfx.nAvgBytesPerSec = wfx.nSamplesPerSec * wfx.nBlockAlign;
        if (waveOutOpen(&hwo, WAVE_MAPPER, &wfx, (DWORD_PTR)waveOutProc, (DWORD_PTR)this, CALLBACK_FUNCTION) != MMSYSERR_NOERROR) {
            hwo = nullptr;
            return;
        }
        for (int i = 0; i < NUM_BUFFERS; i++) {
            bufferData[i].assign(BUFFER_SAMPLES, 0);
            WAVEHDR& h = headers[i];
            ZeroMemory(&h, sizeof(WAVEHDR));
            h.lpData = (LPSTR)bufferData[i].data();
            h.dwBufferLength = BUFFER_SAMPLES * sizeof(int16_t);
            fillBuffer((int16_t*)h.lpData, BUFFER_SAMPLES);
            waveOutPrepareHeader(hwo, &h, sizeof(WAVEHDR));
            waveOutWrite(hwo, &h, sizeof(WAVEHDR));
        }
    }
    void shutdown() {
        if (hwo) {
            waveOutReset(hwo);
            for (int i = 0; i < NUM_BUFFERS; i++) waveOutUnprepareHeader(hwo, &headers[i], sizeof(WAVEHDR));
            waveOutClose(hwo);
            hwo = nullptr;
        }
    }
#else
    void init() {}
    void shutdown() {}
#endif
};
`,

  "src/shader.h": `#pragma once
#include "gl_core.h"
#include <string>
#include <fstream>
#include <sstream>
#include <iostream>

inline std::string readFile(const std::string& path) {
    std::ifstream f(path);
    if (!f) { std::cerr << "Failed to open " << path << std::endl; return ""; }
    std::stringstream ss;
    ss << f.rdbuf();
    return ss.str();
}

inline GLuint compileShader(GLenum type, const std::string& src) {
    GLuint shader = glCreateShader(type);
    const char* csrc = src.c_str();
    glShaderSource(shader, 1, &csrc, nullptr);
    glCompileShader(shader);
    GLint ok;
    glGetShaderiv(shader, GL_COMPILE_STATUS, &ok);
    if (!ok) {
        char log[2048];
        glGetShaderInfoLog(shader, 2048, nullptr, log);
        std::cerr << "Shader compile error: " << log << std::endl;
    }
    return shader;
}

inline GLuint loadProgram(const std::string& vertPath, const std::string& fragPath) {
    std::string vsrc = readFile(vertPath);
    std::string fsrc = readFile(fragPath);
    GLuint vs = compileShader(GL_VERTEX_SHADER, vsrc);
    GLuint fs = compileShader(GL_FRAGMENT_SHADER, fsrc);
    GLuint prog = glCreateProgram();
    glAttachShader(prog, vs);
    glAttachShader(prog, fs);
    glLinkProgram(prog);
    GLint ok;
    glGetProgramiv(prog, GL_LINK_STATUS, &ok);
    if (!ok) {
        char log[2048];
        glGetProgramInfoLog(prog, 2048, nullptr, log);
        std::cerr << "Program link error: " << log << std::endl;
    }
    glDeleteShader(vs);
    glDeleteShader(fs);
    return prog;
}
`,

  "src/gl_core.h": `// gl_core.h - tiny hand-rolled OpenGL 3.3 core loader.
// Avoids needing glad/glew as an external dependency: we only load the
// handful of functions this project actually calls, via glfwGetProcAddress.
#pragma once

// On Windows, GL/gl.h depends on APIENTRY/WINGDIAPI/CALLBACK macros that
// come from windows.h. It must be included first, or gl.h's declarations
// parse incorrectly under MSVC (missing type specifier / redefinition
// errors for WINGDIAPI / APIENTRY).
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

#include <GL/gl.h>

#ifndef GL_GLEXT_PROTOTYPES
#define GL_GLEXT_PROTOTYPES
#endif

// ---- types that core GL headers don't always provide ----
typedef char GLchar;
typedef ptrdiff_t GLsizeiptr;
typedef ptrdiff_t GLintptr;

// X-macro list: (returnType, name, paramList)
#define GL_FUNC_LIST \\
    X(void,  glGenVertexArrays, (GLsizei n, GLuint* arrays)) \\
    X(void,  glBindVertexArray, (GLuint array)) \\
    X(void,  glDeleteVertexArrays, (GLsizei n, const GLuint* arrays)) \\
    X(void,  glGenBuffers, (GLsizei n, GLuint* buffers)) \\
    X(void,  glBindBuffer, (GLenum target, GLuint buffer)) \\
    X(void,  glBufferData, (GLenum target, GLsizeiptr size, const void* data, GLenum usage)) \\
    X(void,  glBufferSubData, (GLenum target, GLintptr offset, GLsizeiptr size, const void* data)) \\
    X(void,  glDeleteBuffers, (GLsizei n, const GLuint* buffers)) \\
    X(void,  glVertexAttribPointer, (GLuint index, GLint size, GLenum type, GLboolean normalized, GLsizei stride, const void* pointer)) \\
    X(void,  glEnableVertexAttribArray, (GLuint index)) \\
    X(void,  glDisableVertexAttribArray, (GLuint index)) \\
    X(GLuint, glCreateShader, (GLenum type)) \\
    X(void,  glShaderSource, (GLuint shader, GLsizei count, const GLchar* const* string, const GLint* length)) \\
    X(void,  glCompileShader, (GLuint shader)) \\
    X(void,  glGetShaderiv, (GLuint shader, GLenum pname, GLint* params)) \\
    X(void,  glGetShaderInfoLog, (GLuint shader, GLsizei bufSize, GLsizei* length, GLchar* infoLog)) \\
    X(GLuint, glCreateProgram, (void)) \\
    X(void,  glAttachShader, (GLuint program, GLuint shader)) \\
    X(void,  glLinkProgram, (GLuint program)) \\
    X(void,  glGetProgramiv, (GLuint program, GLenum pname, GLint* params)) \\
    X(void,  glGetProgramInfoLog, (GLuint program, GLsizei bufSize, GLsizei* length, GLchar* infoLog)) \\
    X(void,  glUseProgram, (GLuint program)) \\
    X(void,  glDeleteShader, (GLuint shader)) \\
    X(void,  glDeleteProgram, (GLuint program)) \\
    X(GLint, glGetUniformLocation, (GLuint program, const GLchar* name)) \\
    X(void,  glUniform1f, (GLint location, GLfloat v0)) \\
    X(void,  glUniform1i, (GLint location, GLint v0)) \\
    X(void,  glUniform2f, (GLint location, GLfloat v0, GLfloat v1)) \\
    X(void,  glUniform3f, (GLint location, GLfloat v0, GLfloat v1, GLfloat v2)) \\
    X(void,  glUniform4f, (GLint location, GLfloat v0, GLfloat v1, GLfloat v2, GLfloat v3)) \\
    X(void,  glUniformMatrix4fv, (GLint location, GLsizei count, GLboolean transpose, const GLfloat* value)) \\
    X(void,  glGenFramebuffers, (GLsizei n, GLuint* framebuffers)) \\
    X(void,  glBindFramebuffer, (GLenum target, GLuint framebuffer)) \\
    X(void,  glFramebufferTexture2D, (GLenum target, GLenum attachment, GLenum textarget, GLuint texture, GLint level)) \\
    X(void,  glDeleteFramebuffers, (GLsizei n, const GLuint* framebuffers)) \\
    X(GLenum, glCheckFramebufferStatus, (GLenum target)) \\
    X(void,  glGenRenderbuffers, (GLsizei n, GLuint* renderbuffers)) \\
    X(void,  glBindRenderbuffer, (GLenum target, GLuint renderbuffer)) \\
    X(void,  glRenderbufferStorage, (GLenum target, GLenum internalformat, GLsizei width, GLsizei height)) \\
    X(void,  glFramebufferRenderbuffer, (GLenum target, GLenum attachment, GLenum renderbuffertarget, GLuint renderbuffer)) \\
    X(void,  glDeleteRenderbuffers, (GLsizei n, const GLuint* renderbuffers)) \\
    X(void,  glActiveTexture, (GLenum texture)) \\
    X(void,  glGenerateMipmap, (GLenum target)) \\
    X(void,  glDrawBuffers, (GLsizei n, const GLenum* bufs))

#define X(ret, name, params) typedef ret (*name##_t) params; extern name##_t name##_ptr;
GL_FUNC_LIST
#undef X

#define glGenVertexArrays glGenVertexArrays_ptr
#define glBindVertexArray glBindVertexArray_ptr
#define glDeleteVertexArrays glDeleteVertexArrays_ptr
#define glGenBuffers glGenBuffers_ptr
#define glBindBuffer glBindBuffer_ptr
#define glBufferData glBufferData_ptr
#define glBufferSubData glBufferSubData_ptr
#define glDeleteBuffers glDeleteBuffers_ptr
#define glVertexAttribPointer glVertexAttribPointer_ptr
#define glEnableVertexAttribArray glEnableVertexAttribArray_ptr
#define glDisableVertexAttribArray glDisableVertexAttribArray_ptr
#define glCreateShader glCreateShader_ptr
#define glShaderSource glShaderSource_ptr
#define glCompileShader glCompileShader_ptr
#define glGetShaderiv glGetShaderiv_ptr
#define glGetShaderInfoLog glGetShaderInfoLog_ptr
#define glCreateProgram glCreateProgram_ptr
#define glAttachShader glAttachShader_ptr
#define glLinkProgram glLinkProgram_ptr
#define glGetProgramiv glGetProgramiv_ptr
#define glGetProgramInfoLog glGetProgramInfoLog_ptr
#define glUseProgram glUseProgram_ptr
#define glDeleteShader glDeleteShader_ptr
#define glDeleteProgram glDeleteProgram_ptr
#define glGetUniformLocation glGetUniformLocation_ptr
#define glUniform1f glUniform1f_ptr
#define glUniform1i glUniform1i_ptr
#define glUniform2f glUniform2f_ptr
#define glUniform3f glUniform3f_ptr
#define glUniform4f glUniform4f_ptr
#define glUniformMatrix4fv glUniformMatrix4fv_ptr
#define glGenFramebuffers glGenFramebuffers_ptr
#define glBindFramebuffer glBindFramebuffer_ptr
#define glFramebufferTexture2D glFramebufferTexture2D_ptr
#define glDeleteFramebuffers glDeleteFramebuffers_ptr
#define glCheckFramebufferStatus glCheckFramebufferStatus_ptr
#define glGenRenderbuffers glGenRenderbuffers_ptr
#define glBindRenderbuffer glBindRenderbuffer_ptr
#define glRenderbufferStorage glRenderbufferStorage_ptr
#define glFramebufferRenderbuffer glFramebufferRenderbuffer_ptr
#define glDeleteRenderbuffers glDeleteRenderbuffers_ptr
#define glActiveTexture glActiveTexture_ptr
#define glGenerateMipmap glGenerateMipmap_ptr
#define glDrawBuffers glDrawBuffers_ptr

// GL constants that may be missing from old system GL/gl.h headers
#ifndef GL_ARRAY_BUFFER
#define GL_ARRAY_BUFFER 0x8892
#endif
#ifndef GL_ELEMENT_ARRAY_BUFFER
#define GL_ELEMENT_ARRAY_BUFFER 0x8893
#endif
#ifndef GL_STATIC_DRAW
#define GL_STATIC_DRAW 0x88E4
#endif
#ifndef GL_DYNAMIC_DRAW
#define GL_DYNAMIC_DRAW 0x88E8
#endif
#ifndef GL_FRAGMENT_SHADER
#define GL_FRAGMENT_SHADER 0x8B30
#endif
#ifndef GL_VERTEX_SHADER
#define GL_VERTEX_SHADER 0x8B31
#endif
#ifndef GL_COMPILE_STATUS
#define GL_COMPILE_STATUS 0x8B81
#endif
#ifndef GL_LINK_STATUS
#define GL_LINK_STATUS 0x8B82
#endif
#ifndef GL_FRAMEBUFFER
#define GL_FRAMEBUFFER 0x8D40
#endif
#ifndef GL_RENDERBUFFER
#define GL_RENDERBUFFER 0x8D41
#endif
#ifndef GL_COLOR_ATTACHMENT0
#define GL_COLOR_ATTACHMENT0 0x8CE0
#endif
#ifndef GL_DEPTH_ATTACHMENT
#define GL_DEPTH_ATTACHMENT 0x8D00
#endif
#ifndef GL_DEPTH_COMPONENT24
#define GL_DEPTH_COMPONENT24 0x81A6
#endif
#ifndef GL_FRAMEBUFFER_COMPLETE
#define GL_FRAMEBUFFER_COMPLETE 0x8CD5
#endif
#ifndef GL_CLAMP_TO_EDGE
#define GL_CLAMP_TO_EDGE 0x812F
#endif
#ifndef GL_TEXTURE0
#define GL_TEXTURE0 0x84C0
#endif
#ifndef GL_TEXTURE1
#define GL_TEXTURE1 0x84C1
#endif
#ifndef GL_TEXTURE2
#define GL_TEXTURE2 0x84C2
#endif
#ifndef GL_TEXTURE3
#define GL_TEXTURE3 0x84C3
#endif
#ifndef GL_MULTISAMPLE
#define GL_MULTISAMPLE 0x809D
#endif
#ifndef GL_TEXTURE_WRAP_R
#define GL_TEXTURE_WRAP_R 0x8072
#endif
#ifndef GL_FUNC_ADD
#define GL_FUNC_ADD 0x8006
#endif
#ifndef GL_CLAMP_TO_BORDER
#define GL_CLAMP_TO_BORDER 0x812D
#endif

void load_gl_functions();
`,

  "src/gl_core.cpp": `#include "gl_core.h"
#define GLFW_INCLUDE_NONE
#include <GLFW/glfw3.h>

#define X(ret, name, params) name##_t name##_ptr = nullptr;
GL_FUNC_LIST
#undef X

void load_gl_functions() {
#define X(ret, name, params) name##_ptr = (name##_t)glfwGetProcAddress(#name);
    GL_FUNC_LIST
#undef X
}
`,

  "shaders/tile.vert": `#version 330 core
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUV;

uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProj;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUV;

void main() {
    vec4 world = uModel * vec4(aPos, 1.0);
    vWorldPos = world.xyz;
    vNormal = mat3(uModel) * aNormal;
    vUV = aUV;
    gl_Position = uProj * uView * world;
}
`,

  "shaders/tile.frag": `#version 330 core
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUV;

out vec4 FragColor;

uniform vec3 uViewPos;
uniform vec3 uLightDir;
uniform vec3 uBaseColor;
uniform float uTileScale;     // how many tiles per world unit
uniform float uGroutWidth;    // 0..1 fraction of tile cell
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uAmbient;       // base ambient level - keep low for a dim, creepy facility

#define MAX_LIGHTS 6
uniform vec3 uLightPos[MAX_LIGHTS];
uniform vec3 uLightColor[MAX_LIGHTS];
uniform int uNumLights;

void main() {
    vec2 uv = vUV * uTileScale;
    vec2 cell = fract(uv);
    vec2 gridDist = min(cell, 1.0 - cell);
    float lineWidth = uGroutWidth;
    float lineX = smoothstep(0.0, lineWidth, gridDist.x);
    float lineY = smoothstep(0.0, lineWidth, gridDist.y);
    float grout = lineX * lineY; // 1 = tile body, 0 = grout line

    vec3 tileColor = uBaseColor;
    // subtle per-tile brightness variation for realism
    vec2 cellId = floor(uv);
    float variation = fract(sin(dot(cellId, vec2(12.9898,78.233))) * 43758.5453);
    tileColor *= 0.94 + 0.06 * variation;

    vec3 groutColor = vec3(0.03, 0.05, 0.07);
    vec3 albedo = mix(groutColor, tileColor, grout);

    vec3 N = normalize(vNormal);
    vec3 L = normalize(-uLightDir);
    float diff = max(dot(N, L), 0.0);
    vec3 color = albedo * (uAmbient + diff * 0.30);

    // Ceiling light panels: real falloff, so rooms sit in dark corridors
    // between glowing pools of light near each panel - the "creepy alone"
    // ambiance and the visual cue for where the static hiss gets loud.
    for (int i = 0; i < MAX_LIGHTS; i++) {
        if (i >= uNumLights) break;
        vec3 toL = uLightPos[i] - vWorldPos;
        float d = length(toL);
        vec3 Ld = toL / max(d, 0.001);
        float ndotl = max(dot(N, Ld), 0.05);
        float atten = 1.0 / (1.0 + 0.10 * d + 0.045 * d * d);
        color += albedo * uLightColor[i] * ndotl * atten * 1.6;
    }

    // slight specular sheen on the ceramic
    vec3 V = normalize(uViewPos - vWorldPos);
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 48.0) * 0.15;
    color += spec;

    // distance fog to sell the long liminal corridor
    float dist = length(uViewPos - vWorldPos);
    float fog = 1.0 - exp(-uFogDensity * dist);
    color = mix(color, uFogColor, clamp(fog, 0.0, 1.0));

    FragColor = vec4(color, 1.0);
}
`,

  "shaders/water.vert": `#version 330 core
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUV;

uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uTime;

out vec3 vWorldPos;
out vec2 vUV;
out vec3 vNormal;
out vec4 vClipPos;

// Gerstner wave helper: returns displacement and accumulates derivatives for normal calc
struct Wave { vec2 dir; float steepness; float wavelength; float speed; };

vec3 gerstner(vec2 pos, float t, out vec3 tangent, out vec3 binormal) {
    Wave waves[5];
    waves[0] = Wave(normalize(vec2(1.0, 0.2)),  0.18, 3.2,  0.9);
    waves[1] = Wave(normalize(vec2(0.3, 1.0)),  0.14, 2.1,  1.3);
    waves[2] = Wave(normalize(vec2(-0.6,0.5)),  0.10, 1.3,  1.8);
    waves[3] = Wave(normalize(vec2(0.8,-0.4)),  0.07, 0.7,  2.6);
    waves[4] = Wave(normalize(vec2(-0.9,-0.3)), 0.05, 0.35, 3.6);

    vec3 sum = vec3(pos.x, 0.0, pos.y);
    tangent = vec3(1.0, 0.0, 0.0);
    binormal = vec3(0.0, 0.0, 1.0);

    for (int i = 0; i < 5; i++) {
        float k = 6.28318 / waves[i].wavelength;
        float w = k * waves[i].speed;
        float theta = dot(waves[i].dir, pos) * k + t * w;
        float a = waves[i].steepness / k;
        float s = sin(theta);
        float c = cos(theta);

        sum.x += waves[i].dir.x * a * c;
        sum.z += waves[i].dir.y * a * c;
        sum.y += a * s;

        float wa = w * a;
        tangent.x  -= waves[i].dir.x * waves[i].dir.x * waves[i].steepness * s;
        tangent.y  += waves[i].dir.x * waves[i].steepness * c;
        tangent.z  -= waves[i].dir.x * waves[i].dir.y * waves[i].steepness * s;

        binormal.x -= waves[i].dir.x * waves[i].dir.y * waves[i].steepness * s;
        binormal.y += waves[i].dir.y * waves[i].steepness * c;
        binormal.z -= waves[i].dir.y * waves[i].dir.y * waves[i].steepness * s;
    }
    return sum;
}

void main() {
    vec3 tangent, binormal;
    vec3 displaced = gerstner(aPos.xz, uTime, tangent, binormal);

    vec3 N = normalize(cross(binormal, tangent));
    vNormal = N;

    vec4 world = uModel * vec4(displaced, 1.0);
    vWorldPos = world.xyz;
    vUV = aUV;

    vec4 clip = uProj * uView * world;
    vClipPos = clip;
    gl_Position = clip;
}
`,

  "shaders/water.frag": `#version 330 core
in vec3 vWorldPos;
in vec2 vUV;
in vec3 vNormal;
in vec4 vClipPos;

out vec4 FragColor;

uniform sampler2D uReflectionTex;
uniform sampler2D uRefractionTex;
uniform vec3 uViewPos;
uniform vec3 uLightDir;
uniform float uTime;
uniform vec3 uWaterColor;
uniform vec3 uDeepColor;

float fresnelSchlick(float cosTheta, float F0) {
    return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

void main() {
    vec3 N = normalize(vNormal);

    // small extra ripple from scrolling sine fields, layered on top of the
    // Gerstner-displaced normal for fine high-frequency detail
    vec2 p = vWorldPos.xz;
    float ripple =
        sin(p.x * 4.0 + uTime * 1.7) * 0.02 +
        sin((p.x + p.y) * 6.3 - uTime * 2.3) * 0.015 +
        sin(p.y * 5.1 + uTime * 1.1) * 0.018;
    N = normalize(N + vec3(ripple, 0.0, ripple * 0.6));

    vec3 V = normalize(uViewPos - vWorldPos);
    vec3 L = normalize(-uLightDir);

    // screen-space coords for reflection/refraction lookups, distorted by the normal
    vec2 ndc = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;
    vec2 distortion = N.xz * 0.035;

    vec2 reflUV = clamp(vec2(ndc.x, 1.0 - ndc.y) + distortion, 0.001, 0.999);
    vec2 refrUV = clamp(ndc + distortion, 0.001, 0.999);

    vec3 reflColor = texture(uReflectionTex, reflUV).rgb;
    vec3 refrColor = texture(uRefractionTex, refrUV).rgb;

    // depth-based tint: blend refracted scene toward deep water color
    refrColor = mix(refrColor, uDeepColor, 0.45);

    float cosTheta = max(dot(N, V), 0.0);
    float fresnel = fresnelSchlick(cosTheta, 0.02);

    vec3 base = mix(refrColor, reflColor, fresnel);
    base = mix(base, uWaterColor, 0.18);

    // sun specular highlight
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 180.0);
    base += vec3(1.0, 0.98, 0.9) * spec * 1.5;

    // soft fake caustics shimmering on the water surface itself
    float caustic = sin(p.x * 3.0 + uTime) * sin(p.y * 3.3 - uTime * 0.8);
    caustic = smoothstep(0.6, 1.0, caustic) * 0.08;
    base += vec3(0.6, 0.9, 1.0) * caustic;

    FragColor = vec4(base, 0.93);
}
`,

  "shaders/unlit.vert": `#version 330 core
layout(location = 0) in vec3 aPos;
layout(location = 2) in vec2 aUV;
uniform mat4 uModel;
uniform mat4 uView;
uniform mat4 uProj;
out vec2 vUV;
void main() {
    vUV = aUV;
    gl_Position = uProj * uView * uModel * vec4(aPos, 1.0);
}
`,

  "shaders/unlit.frag": `#version 330 core
in vec2 vUV;
out vec4 FragColor;

uniform int uMode; // 0 = skylight glow, 1 = notice sign
uniform vec3 uColor;

float circle(vec2 uv, vec2 center, float r) {
    return smoothstep(r, r - 0.01, length(uv - center));
}

void main() {
    if (uMode == 0) {
        // skylight: bright frosted glass with soft vignette
        float v = 1.0 - smoothstep(0.3, 0.75, length(vUV - 0.5));
        vec3 col = mix(vec3(0.65, 0.75, 0.85), vec3(1.0), v);
        FragColor = vec4(col * uColor, 1.0);
        return;
    }

    // ---- Notice sign, drawn procedurally to match the reference photo ----
    vec3 col = vec3(0.06, 0.27, 0.55); // blue plate
    vec2 uv = vUV;

    // white border inset
    vec2 b = abs(uv - 0.5);
    float border = step(0.46, max(b.x, b.y)) - step(0.50, max(b.x,b.y));
    col = mix(col, vec3(0.9), border);

    // bolt holes at corners
    float bolts = circle(uv, vec2(0.07,0.93),0.025) + circle(uv, vec2(0.93,0.93),0.025) +
                  circle(uv, vec2(0.07,0.07),0.025) + circle(uv, vec2(0.93,0.07),0.025);
    col = mix(col, vec3(0.75), clamp(bolts,0.0,1.0));

    // "NOTICE" title bar (approximated as clean white block of letters via stripes)
    if (uv.y > 0.78 && uv.y < 0.92) {
        float stripes = step(0.5, fract(uv.x * 14.0));
        if (uv.x > 0.12 && uv.x < 0.88) col = mix(col, vec3(1.0), stripes*0.0 + 1.0);
    }

    // two red prohibition icons
    vec2 c1 = vec2(0.32, 0.58);
    vec2 c2 = vec2(0.62, 0.58);
    float ring1 = circle(uv,c1,0.14) - circle(uv,c1,0.115);
    float ring2 = circle(uv,c2,0.14) - circle(uv,c2,0.115);
    float disc1 = circle(uv,c1,0.14);
    float disc2 = circle(uv,c2,0.14);
    col = mix(col, vec3(0.95), clamp(disc1+disc2,0.0,1.0));
    col = mix(col, vec3(0.8,0.05,0.05), clamp(ring1+ring2,0.0,1.0));
    // diagonal slash through each icon
    float slash1 = smoothstep(0.012,0.0, abs((uv.x-c1.x)-(uv.y-c1.y))) * disc1;
    float slash2 = smoothstep(0.012,0.0, abs((uv.x-c2.x)-(uv.y-c2.y))) * disc2;
    col = mix(col, vec3(0.8,0.05,0.05), clamp(slash1+slash2,0.0,1.0));

    // text block "NO RUNNING OR ROUGH PLAY ALLOWED" approximated with text-like bars
    for (int i = 0; i < 3; i++) {
        float y0 = 0.40 - float(i) * 0.10;
        if (uv.y > y0 - 0.045 && uv.y < y0 + 0.045 && uv.x > 0.18 && uv.x < 0.82) {
            float chars = step(0.35, fract(uv.x * 26.0 + float(i)*3.0));
            col = mix(col, vec3(0.95), chars * 0.9);
        }
    }

    FragColor = vec4(col, 1.0);
}
`,

  "CMakeLists.txt": `cmake_minimum_required(VERSION 3.15)
project(Poolrooms CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

include(FetchContent)

# GLFW - windowing/input
FetchContent_Declare(
  glfw
  GIT_REPOSITORY https://github.com/glfw/glfw.git
  GIT_TAG        3.4
)
set(GLFW_BUILD_DOCS OFF CACHE BOOL "" FORCE)
set(GLFW_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(GLFW_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
FetchContent_MakeAvailable(glfw)

# GLM - math
FetchContent_Declare(
  glm
  GIT_REPOSITORY https://github.com/g-truc/glm.git
  GIT_TAG        1.0.1
)
FetchContent_MakeAvailable(glm)

add_executable(poolrooms
  src/main.cpp
  src/gl_core.cpp
)

target_include_directories(poolrooms PRIVATE src)
target_link_libraries(poolrooms PRIVATE glfw glm::glm)

if (WIN32)
  target_link_libraries(poolrooms PRIVATE opengl32 winmm)
elseif(APPLE)
  target_link_libraries(poolrooms PRIVATE "-framework OpenGL")
else()
  find_package(OpenGL REQUIRED)
  target_link_libraries(poolrooms PRIVATE OpenGL::GL)
endif()

# Copy shaders next to the built executable so relative paths in main.cpp work
add_custom_command(TARGET poolrooms POST_BUILD
  COMMAND \${CMAKE_COMMAND} -E copy_directory
          \${CMAKE_SOURCE_DIR}/shaders $<TARGET_FILE_DIR:poolrooms>/shaders
)
`
};

function ensureDir(filePath) {
  const dir = path.dirname(filePath);
  if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
}

console.log('Generating Poolrooms project structure...');
for (const [relPath, content] of Object.entries(FILES)) {
  ensureDir(relPath);
  fs.writeFileSync(relPath, content, 'utf8');
  console.log('  wrote ' + relPath);
}
console.log('');
console.log('Done! Project structure created:');
console.log('  CMakeLists.txt');
console.log('  src/   (main.cpp, maze.h, geom.h, audio.h, gl_core.h/.cpp, shader.h)');
console.log('  shaders/ (tile.*, water.*, unlit.*)');
console.log('');
console.log('Next steps:');
console.log('  npm run build   # configures + builds with CMake (fetches GLFW + GLM automatically)');
console.log('  npm run start   # runs the built executable');
