// AMD FSR 1: EASU (upscale) and RCAS (sharpen), 32-bit path, as compute shaders.
#define A_GPU 1
#define A_HLSL 1
#include "third_party/fsr1/ffx_a.h"

cbuffer FsrParams : register(b0)
{
    uint4 Const0;
    uint4 Const1;
    uint4 Const2;
    uint4 Const3;
};

SamplerState LinearClamp : register(s0);
Texture2D<float4> Input : register(t0);
RWTexture2D<float4> Output : register(u0);

#define FSR_EASU_F 1
AF4 FsrEasuRF(AF2 p) { return Input.GatherRed(LinearClamp, p, int2(0, 0)); }
AF4 FsrEasuGF(AF2 p) { return Input.GatherGreen(LinearClamp, p, int2(0, 0)); }
AF4 FsrEasuBF(AF2 p) { return Input.GatherBlue(LinearClamp, p, int2(0, 0)); }

#define FSR_RCAS_F 1
AF4 FsrRcasLoadF(ASU2 p) { return Input.Load(int3(ASU2(p), 0)); }
void FsrRcasInputF(inout AF1 r, inout AF1 g, inout AF1 b) {}

#include "third_party/fsr1/ffx_fsr1.h"

void easuAt(AU2 pos)
{
    AF3 c;
    FsrEasuF(c, pos, Const0, Const1, Const2, Const3);
    Output[pos] = AF4(c, 1);
}

void rcasAt(AU2 pos)
{
    AF3 c;
    FsrRcasF(c.r, c.g, c.b, pos, Const0);
    Output[pos] = AF4(c, 1);
}

// each group covers 16x16 pixels with 64 threads
[numthreads(64, 1, 1)]
void CSEasu(uint3 tid : SV_GroupThreadID, uint3 gid : SV_GroupID)
{
    AU2 p = ARmp8x8(tid.x) + AU2(gid.x << 4u, gid.y << 4u);
    easuAt(p); p.x += 8u; easuAt(p); p.y += 8u; easuAt(p); p.x -= 8u; easuAt(p);
}

[numthreads(64, 1, 1)]
void CSRcas(uint3 tid : SV_GroupThreadID, uint3 gid : SV_GroupID)
{
    AU2 p = ARmp8x8(tid.x) + AU2(gid.x << 4u, gid.y << 4u);
    rcasAt(p); p.x += 8u; rcasAt(p); p.y += 8u; rcasAt(p); p.x -= 8u; rcasAt(p);
}
