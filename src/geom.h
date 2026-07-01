// geom.h - shared vertex/mesh/quad helpers used by both main.cpp and maze.h.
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
