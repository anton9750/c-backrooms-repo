#version 330 core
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
