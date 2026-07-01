#version 330 core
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
