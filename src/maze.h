// maze.h - procedural "pool facility" maze: a grid of interconnected rooms,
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
