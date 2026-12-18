// SOV smoothness engine: motion search and the ×2 middle frame.
//
// Motion is searched on a luma pyramid (1/2, 1/4, 1/8 size), coarse to fine,
// with symmetric block matching: a block centred on a pixel of the middle frame
// is compared between prev(p - v/2) and curr(p + v/2). The vector found is the
// motion at the middle frame itself, so the middle frame has no holes.

cbuffer Params : register(b0)
{
    uint2 SrcSize;      // size of the texture read by this pass
    uint2 DstSize;      // size of the texture written by this pass
    uint  BlockSize;    // motion block, in pixels of the current level
    int   SearchRadius; // search range around the predicted vector
    float Phase;        // 0.5: middle frame; 1.5: predicted frame (low latency)
    float Sharpness;    // 0..1, used by the output pass
    uint  HasCoarse;    // 1 when a coarser level's vectors exist
    float FlowScale;    // level pixels -> full-size pixels
    float2 Pad;
};

SamplerState Linear : register(s0);

// ---------------------------------------------------------------- pyramid

Texture2D<float4> ColorIn : register(t0);
RWTexture2D<float> LumaOut : register(u0);

float luma(float3 c) { return dot(c, float3(0.299, 0.587, 0.114)); }

// full-size colour -> half-size luma
[numthreads(8, 8, 1)]
void CSLuma(uint3 id : SV_DispatchThreadID)
{
    if (any(id.xy >= DstSize)) return;
    float2 uv = (float2(id.xy) * 2.0 + 1.0) / float2(SrcSize);
    LumaOut[id.xy] = luma(ColorIn.SampleLevel(Linear, uv, 0).rgb);
}

Texture2D<float> LumaIn : register(t0);

[numthreads(8, 8, 1)]
void CSDown(uint3 id : SV_DispatchThreadID)
{
    if (any(id.xy >= DstSize)) return;
    float2 uv = (float2(id.xy) * 2.0 + 1.0) / float2(SrcSize);
    LumaOut[id.xy] = LumaIn.SampleLevel(Linear, uv, 0);
}

// ---------------------------------------------------------------- motion search

Texture2D<float> LumaPrev : register(t0);
Texture2D<float> LumaCurr : register(t1);
Texture2D<float2> Coarse : register(t2);
RWTexture2D<float2> FlowOut : register(u0);

float blockCost(float2 centre, float2 v)
{
    float2 inv = 1.0 / float2(SrcSize);
    float half_b = BlockSize * 0.5;
    float sad = 0;
    [loop] for (uint y = 0; y < BlockSize; y += 1)
    {
        [loop] for (uint x = 0; x < BlockSize; x += 1)
        {
            float2 p = centre + float2(x, y) - half_b + 0.5;
            float a = LumaPrev.SampleLevel(Linear, (p - v * 0.5) * inv, 0);
            float b = LumaCurr.SampleLevel(Linear, (p + v * 0.5) * inv, 0);
            sad += abs(a - b);
        }
    }
    return sad / (BlockSize * BlockSize);
}

// one thread per block; SrcSize is this level's luma size, DstSize the vector grid
[numthreads(8, 8, 1)]
void CSFlow(uint3 id : SV_DispatchThreadID)
{
    if (any(id.xy >= DstSize)) return;
    float2 centre = (float2(id.xy) + 0.5) * BlockSize;
    float2 pred = 0;
    if (HasCoarse != 0)
        pred = Coarse[min(id.xy / 2, (DstSize - 1) / 2)] * 2.0;

    // zero motion is always a candidate; search around the coarse guess and,
    // when there is one, around no motion too, in case the coarse level missed
    // a small object
    float2 best = 0;
    float bestCost = blockCost(centre, 0) + 0.002;
    uint centres = HasCoarse != 0 ? 2 : 1;
    [loop] for (uint k = 0; k < centres; k++)
    {
        float2 base = k == 0 ? pred : float2(0, 0);
        [loop] for (int dy = -SearchRadius; dy <= SearchRadius; dy++)
        {
            [loop] for (int dx = -SearchRadius; dx <= SearchRadius; dx++)
            {
                float2 v = base + float2(dx, dy);
                // a small cost for straying from the centre keeps flat areas steady
                float c = blockCost(centre, v) + 0.0005 * length(float2(dx, dy));
                if (c < bestCost) { bestCost = c; best = v; }
            }
        }
    }
    FlowOut[id.xy] = best;
}

// Each block may take a neighbour's vector when that vector matches this block
// better. Lone wrong vectors are replaced, but a small object moving on its own
// keeps its vector (a plain median would erase it). LumaPrev/LumaCurr are this
// level's luma (t0, t1); the raw vectors are read from t2.
Texture2D<float2> FlowIn : register(t2);

[numthreads(8, 8, 1)]
void CSSmooth(uint3 id : SV_DispatchThreadID)
{
    if (any(id.xy >= DstSize)) return;
    float2 centre = (float2(id.xy) + 0.5) * BlockSize;
    float2 own = FlowIn[id.xy];
    float2 best = own;
    float bestCost = blockCost(centre, own);
    [loop] for (int y = -1; y <= 1; y++)
    {
        [loop] for (int x = -1; x <= 1; x++)
        {
            float2 v = FlowIn[clamp(int2(id.xy) + int2(x, y), int2(0, 0), int2(DstSize) - 1)];
            // a neighbour must be clearly better, so ties keep the block's own vector
            float c = blockCost(centre, v) + 0.001;
            if (c < bestCost) { bestCost = c; best = v; }
        }
    }
    FlowOut[id.xy] = best;
}

// ---------------------------------------------------------------- frame synthesis

Texture2D<float4> Prev : register(t0);
Texture2D<float4> Curr : register(t1);
Texture2D<float2> Flow : register(t2);
RWTexture2D<float4> Out : register(u0);

float4 sampleAt(Texture2D<float4> t, float2 p, float2 inv)
{
    return t.SampleLevel(Linear, p * inv, 0);
}

// DstSize: output size; SrcSize: frame size. Flow is read with normalised coords.
[numthreads(8, 8, 1)]
void CSSynth(uint3 id : SV_DispatchThreadID)
{
    if (any(id.xy >= DstSize)) return;
    float2 inv = 1.0 / float2(SrcSize);
    float2 p = (float2(id.xy) + 0.5) * float2(SrcSize) / float2(DstSize);
    float2 uv = p * inv;

    float2 flowTexel;
    Flow.GetDimensions(flowTexel.x, flowTexel.y);
    flowTexel = 1.0 / flowTexel;

    float2 cand[6];
    cand[0] = Flow.SampleLevel(Linear, uv, 0) * FlowScale;
    cand[1] = 0;
    cand[2] = Flow.SampleLevel(Linear, uv + float2(flowTexel.x, 0), 0) * FlowScale;
    cand[3] = Flow.SampleLevel(Linear, uv - float2(flowTexel.x, 0), 0) * FlowScale;
    cand[4] = Flow.SampleLevel(Linear, uv + float2(0, flowTexel.y), 0) * FlowScale;
    cand[5] = Flow.SampleLevel(Linear, uv - float2(0, flowTexel.y), 0) * FlowScale;

    if (Phase > 1.0)
    {
        // low latency: push the newest frame half a frame further along its motion
        Out[id.xy] = float4(sampleAt(Curr, p - cand[0] * 0.5, inv).rgb, 1);
        return;
    }

    float4 bestA = 0, bestB = 0;
    float bestErr = 1e30;
    [unroll] for (int i = 0; i < 6; i++)
    {
        float4 a = sampleAt(Prev, p - cand[i] * 0.5, inv);
        float4 b = sampleAt(Curr, p + cand[i] * 0.5, inv);
        // the smoothed vector gets a head start; the others must clearly match better
        float err = abs(luma(a.rgb) - luma(b.rgb)) + (i == 0 ? 0.0 : 0.01);
        if (err < bestErr) { bestErr = err; bestA = a; bestB = b; }
    }
    // Where nothing matches (something appearing or disappearing), lean on the
    // newer frame instead of blending two different things: this is what keeps
    // moving edges from leaving a double image or a trail.
    float w = 0.5 + 0.5 * saturate((bestErr - 0.08) / 0.12);
    Out[id.xy] = float4(lerp(bestA.rgb, bestB.rgb, w), 1);
}

// a real frame to the output size, no motion
[numthreads(8, 8, 1)]
void CSCopy(uint3 id : SV_DispatchThreadID)
{
    if (any(id.xy >= DstSize)) return;
    float2 uv = (float2(id.xy) + 0.5) / float2(DstSize);
    Out[id.xy] = float4(Curr.SampleLevel(Linear, uv, 0).rgb, 1);
}
