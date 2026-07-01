#version 330 core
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
