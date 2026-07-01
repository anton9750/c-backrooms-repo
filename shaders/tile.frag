#version 330 core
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
