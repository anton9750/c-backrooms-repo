// audio.h - tiny procedural audio engine. No sound assets, no extra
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

    // Fills `n` mono 16-bit samples. Platform-agnostic on purpose.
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
