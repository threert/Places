# Surface v1

[Place declarations](format.md) describe the experience. A surface describes the content. The reference codec is [kit/surface.ts](../kit/surface.ts). For an example without engine imports, see [Sun Court](../examples/court/export.ts).

## Wire format

Each file in `objects/` is one gzip stream containing one little-endian block, up to 8 MiB after decoding. Use SHA-256 of the complete compressed bytes in the index. The reference encoder uses level 4. Different compressor output requires a different digest even if the surface is unchanged.

All blocks start with 32 bytes. The first four bytes spell ASCII `SFP1` (uint32 `0x31504653`). The next seven 32-bit words are `type, a, b, c, d, e, f`. Words are unsigned integers unless marked float32. Write zero to unused words. The arrays below follow immediately in the order listed, tightly packed. Count and range checks apply before allocation. A zero-based index is local to its block.

| Type | Header after type | Payload |
| --- | --- | --- |
| 1 · mesh | a vertices, b triangles, c instances, d motion ID or 0, e float32 roll or 0 | Vertex arrays, indices and copies as below |
| 2 · atlas | a square edge, b zero-based first layer, c number of layers | `a × a × c` RGBA8 texels in layer order |
| 3 · ground | a width, b height, c float32 origin X, d float32 origin Z, e float32 spacing | `a × b` float32 elevations, X fastest |
| 4 · motion | a ID, b actor count, c sample count, d float32 seconds between samples | `b × c` records of five float32 values, actor index fastest |
| 5 · survey | a signed 16-bit word count | a int16 words arranged in outline records |

### Static and moving surfaces

A mesh block has up to 72,000 vertices, 24,000 triangles and 30,000 instances. Split large work at triangle boundaries. The reference exporter remaps used vertices and retains instances for each piece.

| Array | Values | Encoding |
| --- | --- | --- |
| Position | `3a` float32 | local XYZ metres |
| Normal | `3a` float32 | local XYZ, unit length |
| UV | `2a` float32 | texture coordinates between −4 and +4 |
| Color | `4a` uint8 | sRGB red, green and blue, followed by the texture layer number, 0 for no texture and 1 for the first layer |
| Material | `4a` uint8 | roughness, packed metalness and tint flag, emission and texture mode |
| Index | `3b` uint32 | vertex indices in triples |
| Copies | `10c` float32 | X, Y, Z, rotation about Y in radians, scales X, Y and Z, linear RGB tint |

The material byte channels have the following meaning in the reference viewer.

- Roughness uses the byte divided by 255, clamped to at least 0.1. Metalness uses the low seven bits of the second byte divided by 127. Its high bit enables multiplication by the per-copy color.
- Emission uses the third byte divided by 255. The lighting system can vary its effect over the course of a day. The optional light positions from `place.json` affect nearby surfaces.
- With a texture present, mode 255 samples it directly at UV. Other values multiply the tinted surface by the texture at 32 times UV and use the mode divided by 64 as gain. Mode 64 therefore has unit gain. Keep the layer and mode constant on a triangle. Texture coordinates repeat. Color samples are linearized with exponent 2.2. Alpha in a texture is reserved.
- Copies use translation × rotation × scale. Rotation follows the right-hand rule around Y. Use `[0,0,0,0,1,1,1,1,1,1]` for one identity copy.

All atlas blocks in a release have the same edge size. Use 128, 256, 512 or 1,024 texels and cover the layer sequence starting at zero without gaps or overlaps. The current publisher allows 192 layers and a combined 215,000,000 bytes of texels. Supply one neutral layer for a fully vertex-colored scene.

Exactly one ground field is required. Both dimensions are 2–4,096. Each sample is local Y at `(originX + column × spacing, originZ + row × spacing)`. The value −12,000 marks an unavailable sample. Keep the entire grid within the block size. Ground controls walking height. The publisher also derives a walkability mask from the selected static surfaces.

A motion ID is between 1 and 128. All parts that refer to one ID share its actor count. Each frame stores `[x,y,z,rotationY,distance]` per actor. Negative distance hides the actor. The motion transform precedes the copy's local transform. An optional nonzero roll is the signed travel in metres per radian about local Z. The reference viewer interpolates angles by the short arc, never across a hidden interval, discontinuity or recording boundary. The fixed browser selection keeps moving geometry available throughout the recording.

Survey records describe distant architectural context. A record contains `[count, baseY, roofY, x0, z0, …]`, in local decimetres except for the count. Use a simple polygon of 3–256 points, without repeating the first. The base must be lower than the roof. This presentation is visual only. It is excluded from collisions and from playable building detail.

## Derived navigation data

The publisher computes a separate `NAV1` occupancy field from static triangles and tests the authored tour and ring paths. Authors do not need to submit it. The release records the hash and lengths of the resulting gzip block. See [kit/space.ts](../kit/space.ts).

The 32-byte little-endian header contains four uint32 values (ASCII `NAV1`, width, height and depth), then four float32 values (origin X, Y, Z and cubic cell size). A maximum of 33,554,432 cells follows, one bit per cell. Compute integer cell coordinates as the floor of the offset from origin divided by spacing. Bit `i = (y × depth + z) × width + x` is set if a static surface intersects the cell. Bit 0 is the least significant bit. Pad the last byte with zeros. Check the authored district bounds independently of the occupancy test.

## Separation from a renderer

These inputs contain no GPU buffers, code, external resource paths or engine-specific cluster tables. The current adapter transforms them into a device-local virtual-geometry representation, or into a small fixed selection for a browser. A different renderer can ingest the same source blocks without adopting either generated layout.
