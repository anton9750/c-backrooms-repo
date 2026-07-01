// Poolrooms (liminal flooded pool facility) renderer.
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

// Picks the nearest few light panels to `camPos` and uploads them into prog's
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
    if (!glfwInit()) { std::cerr << "GLFW init failed\n"; return -1; }
    glfwWindowHint(GLFW_CONTEXT_VERSION_MAJOR, 3);
    glfwWindowHint(GLFW_CONTEXT_VERSION_MINOR, 3);
    glfwWindowHint(GLFW_OPENGL_PROFILE, GLFW_OPENGL_CORE_PROFILE);
#ifdef __APPLE__
    glfwWindowHint(GLFW_OPENGL_FORWARD_COMPAT, GL_TRUE);
#endif
    glfwWindowHint(GLFW_SAMPLES, 4);

    GLFWwindow* window = glfwCreateWindow(SCR_W, SCR_H, "Poolrooms - find your way to the light", nullptr, nullptr);
    if (!window) { std::cerr << "Window creation failed\n"; glfwTerminate(); return -1; }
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

    std::cout << "\n=== POOLROOMS FACILITY ===\n"
              << "A maze of flooded pool rooms. Some pools run deep; some are\n"
              << "too shallow to be anything but sad. Follow the light panels\n"
              << "and find your way to the warm glow at the far end.\n"
              << "WASD move, mouse look, SHIFT run, ESC quit.\n\n";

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
                std::cout << "\n=== OBJECTIVE COMPLETE ===\nYou made it to the light at the far end of the facility.\n\n";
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
