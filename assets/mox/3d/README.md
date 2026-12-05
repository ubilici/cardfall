# Mox in 3D

A 3D figurine of Mox in the curled pose, built from the [character sheet](../character-sheet.jpg).

![Mox 3D preview: charcoal and foil](preview.png)

| File | What |
| --- | --- |
| `mox.glb` | Charcoal finish (`#1e1d24`) with off-white eyes, nose and smile. glTF binary, Y up, 1 unit tall. |
| `mox-foil.glb` | Same mesh with the holographic foil gradient and sheen bands as vertex colours. |
| `mox.stl` | Print file: millimetres, Z up, 60 mm tall (104 × 70 × 64 mm), one closed (watertight) solid with a flat base. Wings and horns need supports. |
| `preview.png` | Renders: 3/4 charcoal, 3/4 foil, front, back. |
| `build_mox.py` | The generator. |

## How it is made

`build_mox.py` describes Mox as signed distance fields: ellipsoids for the body, head, cheeks and haunches,
swept tubes for the paws, horns, ears and tail, a sawtooth fin along the tail, spine plates along the back and
two extruded bat-wing outlines (smooth leading edge, scalloped trailing edge). The parts are blended with a
smooth minimum, the eyes and smile are cut in and the nose is raised. Thin grooves around the haunches and on
top of the paws stand in for the negative-space gaps of the 2D mark. The field is sampled on a voxel grid,
meshed with marching cubes, smoothed (Taubin) and decimated to about 160k triangles.

Every proportion is a number in the script; change it and run again:

```sh
pip install numpy scipy scikit-image trimesh pillow fast-simplification
python3 assets/mox/3d/build_mox.py            # about a minute
python3 assets/mox/3d/build_mox.py --voxel 0.01   # quick draft
```

Coordinates: Y up, the head on the −X side, the face turned toward +Z (the character sheet's front view).
