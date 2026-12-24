/*
  Fairy-Stockfish Antichess NNUE evaluator for Sharpfish.
  Loads the embedded Fairy-Stockfish HalfKA (no-king) 512x2-16-32-1 network
  (antichess-dd3cbe53cd4e.nnue, GPL-3.0) with incremental accumulator updates
  and SSE2/SSSE3/WASM-SIMD128 acceleration.
*/

#ifndef VARIANT_ANTICHESS_NNUE_H_INCLUDED
#define VARIANT_ANTICHESS_NNUE_H_INCLUDED

#ifndef VARIANT_STOCK

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <memory>

#if defined(USE_SSE2) || defined(__SSE2__)
    #include <emmintrin.h>
#endif
#if defined(USE_SSSE3) || defined(__SSSE3__)
    #include <tmmintrin.h>
#endif

#include "../bitboard.h"
#include "../position.h"
#include "../types.h"

namespace Stockfish::Variant {

extern const unsigned char AntichessNnueData[];
extern const std::size_t   AntichessNnueSize;

class AntichessNNUE {
   public:
    static constexpr int kNumInputs    = 768;  // 2 colors * 6 piece types * 64 squares
    static constexpr int kHalfDim      = 512;
    static constexpr int kPsqtBuckets  = 8;
    static constexpr int kLayerStacks  = 8;
    static constexpr int kHidden1      = 16;
    static constexpr int kHidden1Pad   = 32;
    static constexpr int kHidden2      = 32;
    static constexpr int kOutputScale  = 16;
    static constexpr int kWeightShift  = 6;

    struct alignas(64) Acc {
        alignas(64) std::int16_t acc[COLOR_NB][kHalfDim];
        alignas(64) std::int32_t psqt[COLOR_NB][kPsqtBuckets];
    };

    struct alignas(64) StackNet {
        alignas(64) std::int32_t b0[kHidden1];
        alignas(64) std::int8_t  w0[kHidden1][kHalfDim * 2];
        alignas(64) std::int32_t b1[kHidden2];
        alignas(64) std::int8_t  w1[kHidden2][kHidden1Pad];
        std::int32_t             b2;
        alignas(64) std::int8_t  w2[kHidden2];
    };

    static const AntichessNNUE& instance() {
        static std::unique_ptr<AntichessNNUE> net = create();
        return *net;
    }

    bool ready() const { return loaded; }

    static constexpr int feature_index(Color perspective, Color pieceColor, PieceType pt, Square sq) {
        int osq  = (perspective == WHITE) ? int(sq) : (int(sq) ^ 56);
        int relC = (pieceColor == perspective) ? 0 : 1;
        return ((2 * (int(pt) - 1) + relC) << 6) | osq;
    }

    void refresh(const Position& pos, Acc& out) const {
        for (int p = 0; p < 2; ++p)
        {
            std::memcpy(out.acc[p], ftBiases, sizeof(ftBiases));
            std::memset(out.psqt[p], 0, sizeof(out.psqt[p]));
        }
        Bitboard bb = pos.pieces();
        while (bb)
        {
            Square    sq = pop_lsb(bb);
            Piece     pc = pos.piece_on(sq);
            Color     c  = color_of(pc);
            PieceType pt = type_of(pc);
            add_feature(out, WHITE, feature_index(WHITE, c, pt, sq));
            add_feature(out, BLACK, feature_index(BLACK, c, pt, sq));
        }
    }

    // Compute next from prev using pre-captured move info (works lazily AFTER do_move).
    void apply_step(Color us, Move m, Piece moved, Piece captured, const Acc& prev, Acc& next) const {
        std::memcpy(&next, &prev, sizeof(Acc));

        const Color     them      = ~us;
        const Square    from      = m.from_sq();
        const Square    to        = m.to_sq();
        const PieceType movedPt   = type_of(moved);
        const bool      kingPromo = Position::is_king_promotion(m);
        const bool      isPromo   = kingPromo || m.type_of() == PROMOTION;
        const PieceType placedPt  = kingPromo ? KING : (isPromo ? m.promotion_type() : movedPt);
        const bool      isEp      = m.type_of() == EN_PASSANT;
        const Square    capSq     = isEp ? Square(to - pawn_push(us)) : to;

        for (Color p : {WHITE, BLACK})
        {
            const int fRem = feature_index(p, us, movedPt, from);
            const int fAdd = feature_index(p, us, placedPt, to);
            if (captured != NO_PIECE)
            {
                const int fCap = feature_index(p, them, type_of(captured), capSq);
                sub_sub_add(next, p, fRem, fCap, fAdd);
            }
            else
            {
                sub_add(next, p, fRem, fAdd);
            }
        }
    }

    // Call BEFORE pos.do_move(m, st) so board[from] and board[to] are intact.
    void push(const Position& pos, Move m, const Acc& prev, Acc& next) const {
        const Color us       = pos.side_to_move();
        const Piece moved    = pos.piece_on(m.from_sq());
        const Piece captured = m.type_of() == EN_PASSANT ? make_piece(~us, PAWN) : pos.piece_on(m.to_sq());
        apply_step(us, m, moved, captured, prev, next);
    }

    Value evaluate(const Position& pos, const Acc& a) const {
        const Color us    = pos.side_to_move();
        const Color them  = ~us;
        const int   count = pos.count<ALL_PIECES>();
        const int   bucket = std::clamp((count - 1) * 8 / 32, 0, kLayerStacks - 1);

        const std::int32_t psqtVal = (a.psqt[us][bucket] - a.psqt[them][bucket]) / 2;

        alignas(64) std::uint8_t inp[kHalfDim * 2];
        clamp_acc(a.acc[us], inp);
        clamp_acc(a.acc[them], inp + kHalfDim);

        const StackNet& st = stacks[bucket];

        alignas(64) std::uint8_t h0[kHidden1Pad];
        std::memset(h0 + kHidden1, 0, kHidden1Pad - kHidden1);
        for (int i = 0; i < kHidden1; ++i)
        {
            std::int32_t sum = st.b0[i] + dot_u8_i8_1024(inp, st.w0[i]);
            int          v   = sum >> kWeightShift;
            h0[i]            = std::uint8_t(v < 0 ? 0 : (v > 127 ? 127 : v));
        }

        alignas(64) std::uint8_t h1[kHidden2];
        for (int i = 0; i < kHidden2; ++i)
        {
            std::int32_t sum = st.b1[i] + dot_u8_i8_16(h0, st.w1[i]);
            int          v   = sum >> kWeightShift;
            h1[i]            = std::uint8_t(v < 0 ? 0 : (v > 127 ? 127 : v));
        }

        std::int32_t out = st.b2 + dot_u8_i8_32(h1, st.w2);
        // Fairy-Stockfish returns (psqt + out) / 16 where 1 pawn ≈ 208 internal;
        // scale by 3/2 so Stockfish 19's UCIEngine::to_cp (~312/pawn) stays aligned.
        std::int32_t raw = ((psqtVal + out) * 3) / (kOutputScale * 2);
        raw              = std::clamp(raw, int(VALUE_TB_LOSS_IN_MAX_PLY) + 1,
                                      int(VALUE_TB_WIN_IN_MAX_PLY) - 1);
        return Value(raw);
    }

   private:
    bool loaded = false;
    alignas(64) std::int16_t ftBiases[kHalfDim];
    alignas(64) std::int16_t ftWeights[kNumInputs][kHalfDim];
    alignas(64) std::int32_t ftPsqt[kNumInputs][kPsqtBuckets];
    alignas(64) StackNet     stacks[kLayerStacks];

    static std::uint32_t read_u32(const unsigned char*& p) {
        std::uint32_t v;
        std::memcpy(&v, p, sizeof(v));
        p += sizeof(v);
        return v;
    }

    static std::unique_ptr<AntichessNNUE> create() {
        auto net = std::make_unique<AntichessNNUE>();
        net->load(AntichessNnueData, AntichessNnueSize);
        return net;
    }

    void load(const unsigned char* data, std::size_t size) {
        if (size < 16)
            return;
        const unsigned char* p   = data;
        const unsigned char* end = data + size;

        std::uint32_t ver     = read_u32(p);
        (void) read_u32(p);  // hash
        std::uint32_t descLen = read_u32(p);
        if (ver != 0x7AF32F20u || p + descLen + 4 > end)
            return;
        p += descLen;
        (void) read_u32(p);  // feature transformer hash

        const std::size_t ftNeeded =
          sizeof(ftBiases) + sizeof(ftWeights) + sizeof(ftPsqt);
        if (p + ftNeeded > end)
            return;
        std::memcpy(ftBiases, p, sizeof(ftBiases));
        p += sizeof(ftBiases);
        std::memcpy(ftWeights, p, sizeof(ftWeights));
        p += sizeof(ftWeights);
        std::memcpy(ftPsqt, p, sizeof(ftPsqt));
        p += sizeof(ftPsqt);

        for (int b = 0; b < kLayerStacks; ++b)
        {
            if (p + 4 > end)
                return;
            (void) read_u32(p);  // network stack hash
            StackNet& st = stacks[b];
            const std::size_t sNeeded = sizeof(st.b0) + sizeof(st.w0) + sizeof(st.b1)
                                      + sizeof(st.w1) + sizeof(st.b2) + sizeof(st.w2);
            if (p + sNeeded > end)
                return;
            std::memcpy(st.b0, p, sizeof(st.b0));
            p += sizeof(st.b0);
            std::memcpy(st.w0, p, sizeof(st.w0));
            p += sizeof(st.w0);
            std::memcpy(st.b1, p, sizeof(st.b1));
            p += sizeof(st.b1);
            std::memcpy(st.w1, p, sizeof(st.w1));
            p += sizeof(st.w1);
            std::memcpy(&st.b2, p, sizeof(st.b2));
            p += sizeof(st.b2);
            std::memcpy(st.w2, p, sizeof(st.w2));
            p += sizeof(st.w2);
        }
        loaded = (p == end);
    }

    inline void add_feature(Acc& a, Color p, int idx) const {
        std::int16_t*       dst = a.acc[p];
        const std::int16_t* w   = ftWeights[idx];
#if defined(USE_SSE2) || defined(__SSE2__)
        for (int j = 0; j < kHalfDim; j += 8)
        {
            __m128i v = _mm_load_si128(reinterpret_cast<const __m128i*>(dst + j));
            __m128i x = _mm_load_si128(reinterpret_cast<const __m128i*>(w + j));
            _mm_store_si128(reinterpret_cast<__m128i*>(dst + j), _mm_add_epi16(v, x));
        }
#else
        for (int j = 0; j < kHalfDim; ++j)
            dst[j] += w[j];
#endif
        for (int k = 0; k < kPsqtBuckets; ++k)
            a.psqt[p][k] += ftPsqt[idx][k];
    }

    inline void sub_add(Acc& a, Color p, int remIdx, int addIdx) const {
        std::int16_t*       dst = a.acc[p];
        const std::int16_t* wr  = ftWeights[remIdx];
        const std::int16_t* wa  = ftWeights[addIdx];
#if defined(USE_SSE2) || defined(__SSE2__)
        for (int j = 0; j < kHalfDim; j += 8)
        {
            __m128i v = _mm_load_si128(reinterpret_cast<const __m128i*>(dst + j));
            v         = _mm_sub_epi16(v, _mm_load_si128(reinterpret_cast<const __m128i*>(wr + j)));
            v         = _mm_add_epi16(v, _mm_load_si128(reinterpret_cast<const __m128i*>(wa + j)));
            _mm_store_si128(reinterpret_cast<__m128i*>(dst + j), v);
        }
#else
        for (int j = 0; j < kHalfDim; ++j)
            dst[j] = std::int16_t(dst[j] - wr[j] + wa[j]);
#endif
        for (int k = 0; k < kPsqtBuckets; ++k)
            a.psqt[p][k] += ftPsqt[addIdx][k] - ftPsqt[remIdx][k];
    }

    inline void sub_sub_add(Acc& a, Color p, int rem1, int rem2, int addIdx) const {
        std::int16_t*       dst = a.acc[p];
        const std::int16_t* wr1 = ftWeights[rem1];
        const std::int16_t* wr2 = ftWeights[rem2];
        const std::int16_t* wa  = ftWeights[addIdx];
#if defined(USE_SSE2) || defined(__SSE2__)
        for (int j = 0; j < kHalfDim; j += 8)
        {
            __m128i v = _mm_load_si128(reinterpret_cast<const __m128i*>(dst + j));
            v         = _mm_sub_epi16(v, _mm_load_si128(reinterpret_cast<const __m128i*>(wr1 + j)));
            v         = _mm_sub_epi16(v, _mm_load_si128(reinterpret_cast<const __m128i*>(wr2 + j)));
            v         = _mm_add_epi16(v, _mm_load_si128(reinterpret_cast<const __m128i*>(wa + j)));
            _mm_store_si128(reinterpret_cast<__m128i*>(dst + j), v);
        }
#else
        for (int j = 0; j < kHalfDim; ++j)
            dst[j] = std::int16_t(dst[j] - wr1[j] - wr2[j] + wa[j]);
#endif
        for (int k = 0; k < kPsqtBuckets; ++k)
            a.psqt[p][k] += ftPsqt[addIdx][k] - ftPsqt[rem1][k] - ftPsqt[rem2][k];
    }

    static inline void clamp_acc(const std::int16_t* src, std::uint8_t* dst) {
#if defined(USE_SSE2) || defined(__SSE2__)
        const __m128i zero = _mm_setzero_si128();
        for (int j = 0; j < kHalfDim; j += 16)
        {
            __m128i v0 = _mm_load_si128(reinterpret_cast<const __m128i*>(src + j));
            __m128i v1 = _mm_load_si128(reinterpret_cast<const __m128i*>(src + j + 8));
            // packs_epi16 saturates signed int16 to signed int8 [-128, 127];
            // max with 0 then clamps to [0, 127]. Wait: _mm_max_epi16 first so negatives become 0,
            // then packs_epi16 saturates [0, 32767] -> [0, 127]!
            v0 = _mm_max_epi16(v0, zero);
            v1 = _mm_max_epi16(v1, zero);
            _mm_store_si128(reinterpret_cast<__m128i*>(dst + j), _mm_packs_epi16(v0, v1));
        }
#else
        for (int j = 0; j < kHalfDim; ++j)
            dst[j] = std::uint8_t(src[j] < 0 ? 0 : (src[j] > 127 ? 127 : src[j]));
#endif
    }

    static inline std::int32_t hsum_epi32(__m128i v) {
#if defined(USE_SSE2) || defined(__SSE2__)
        __m128i hi = _mm_unpackhi_epi64(v, v);
        __m128i s  = _mm_add_epi32(v, hi);
        __m128i s2 = _mm_shuffle_epi32(s, _MM_SHUFFLE(1, 1, 1, 1));
        return _mm_cvtsi128_si32(_mm_add_epi32(s, s2));
#else
        (void) v;
        return 0;
#endif
    }

    static inline std::int32_t dot_u8_i8_1024(const std::uint8_t* a, const std::int8_t* b) {
#if defined(USE_SSSE3) || defined(__SSSE3__)
        const __m128i ones = _mm_set1_epi16(1);
        __m128i       acc0 = _mm_setzero_si128();
        __m128i       acc1 = _mm_setzero_si128();
        for (int j = 0; j < 1024; j += 32)
        {
            __m128i a0 = _mm_load_si128(reinterpret_cast<const __m128i*>(a + j));
            __m128i b0 = _mm_load_si128(reinterpret_cast<const __m128i*>(b + j));
            __m128i a1 = _mm_load_si128(reinterpret_cast<const __m128i*>(a + j + 16));
            __m128i b1 = _mm_load_si128(reinterpret_cast<const __m128i*>(b + j + 16));
            acc0       = _mm_add_epi32(acc0, _mm_madd_epi16(_mm_maddubs_epi16(a0, b0), ones));
            acc1       = _mm_add_epi32(acc1, _mm_madd_epi16(_mm_maddubs_epi16(a1, b1), ones));
        }
        return hsum_epi32(_mm_add_epi32(acc0, acc1));
#else
        std::int32_t sum = 0;
        for (int j = 0; j < 1024; ++j)
            sum += int(a[j]) * int(b[j]);
        return sum;
#endif
    }

    static inline std::int32_t dot_u8_i8_16(const std::uint8_t* a, const std::int8_t* b) {
#if defined(USE_SSSE3) || defined(__SSSE3__)
        const __m128i ones = _mm_set1_epi16(1);
        __m128i       va   = _mm_load_si128(reinterpret_cast<const __m128i*>(a));
        __m128i       vb   = _mm_load_si128(reinterpret_cast<const __m128i*>(b));
        return hsum_epi32(_mm_madd_epi16(_mm_maddubs_epi16(va, vb), ones));
#else
        std::int32_t sum = 0;
        for (int j = 0; j < 16; ++j)
            sum += int(a[j]) * int(b[j]);
        return sum;
#endif
    }

    static inline std::int32_t dot_u8_i8_32(const std::uint8_t* a, const std::int8_t* b) {
#if defined(USE_SSSE3) || defined(__SSSE3__)
        const __m128i ones = _mm_set1_epi16(1);
        __m128i       a0   = _mm_load_si128(reinterpret_cast<const __m128i*>(a));
        __m128i       b0   = _mm_load_si128(reinterpret_cast<const __m128i*>(b));
        __m128i       a1   = _mm_load_si128(reinterpret_cast<const __m128i*>(a + 16));
        __m128i       b1   = _mm_load_si128(reinterpret_cast<const __m128i*>(b + 16));
        __m128i       s0   = _mm_madd_epi16(_mm_maddubs_epi16(a0, b0), ones);
        __m128i       s1   = _mm_madd_epi16(_mm_maddubs_epi16(a1, b1), ones);
        return hsum_epi32(_mm_add_epi32(s0, s1));
#else
        std::int32_t sum = 0;
        for (int j = 0; j < 32; ++j)
            sum += int(a[j]) * int(b[j]);
        return sum;
#endif
    }
};

}  // namespace Stockfish::Variant

#endif  // VARIANT_STOCK
#endif  // VARIANT_ANTICHESS_NNUE_H_INCLUDED
