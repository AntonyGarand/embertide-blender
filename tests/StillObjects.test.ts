import { expect, it } from "vitest";

import { BinaryWriter } from "../exporter/src/BinaryWriter";
import { MeshSource, MeshStore } from "../exporter/src/MeshStore";
import { StillObjects } from "../exporter/src/StillObjects";
import type { TextureLoader } from "../exporter/vendor/rs/texture/TextureLoader";

/** A triangle; its corners are a tile from the origin at most. */
const triangle = {
    verticesCount: 3,
    verticesX: [0, 128, 0],
    verticesY: [0, 0, 0],
    verticesZ: [0, 0, 128],
    faceCount: 1,
    indices1: [0],
    indices2: [1],
    indices3: [2],
    faceColors: [1],
    faceColors1: [1],
    faceColors2: [1],
    faceColors3: [1],
} as unknown as MeshSource;

function setUp() {
    const out = new BinaryWriter();
    const meshes = new MeshStore(out, {} as TextureLoader);
    const still = new StillObjects(meshes);
    const thing = (name: string, x: number, model: MeshSource | undefined = triangle) => ({
        name,
        collection: "Scenery",
        model,
        location: [x, 0, 0] as const,
    });
    const floats = ([, offset, length]: [string, number, number]) =>
        Array.from({ length }, (_, i) => out.toBuffer().readFloatLE(offset + i * 4));
    return { still, meshes, thing, floats };
}

it("joins what has the same name, around its middle", () => {
    const { still, meshes, thing, floats } = setUp();
    still.add(thing("Tree", 2));
    still.add(thing("Rock", 5));
    still.add(thing("Tree", 4));

    const [tree, rock, ...others] = still.write();
    expect(others).toEqual([]);
    expect(tree).toMatchObject({ name: "Tree", location: [3, 0, 0], visible: null });
    expect(rock).toMatchObject({ name: "Rock", location: [5, 0, 0] });
    const { vertices, faces } = meshes.meshes[tree.mesh];
    expect(floats(vertices)).toEqual([
        ...[-1, 0, 0, 0, 0, 0, -1, 1, 0],
        ...[1, 0, 0, 2, 0, 0, 1, 1, 0],
    ]);
    expect(faces[2]).toBe(6);
});

it("only joins what comes and goes at the same times", () => {
    const { still, thing } = setUp();
    still.show("a", 0, 5, () => thing("Tile", 0));
    still.show("b", 0, 5, () => thing("Tile", 1));
    still.show("c", 0, 4, () => thing("Tile", 2));
    for (const key of ["a", "b"]) {
        still.show(key, 5, 6, () => thing("Tile", 9));
        still.show(key, 8, 9, () => thing("Tile", 9));
    }
    expect(still.write().map(({ location, visible }) => [location[0], visible])).toEqual([
        [
            0.5,
            [
                [0, 6],
                [8, 9],
            ],
        ],
        [2, [[0, 4]]],
    ]);
});

it("joins what is see-through by place, whatever its name", () => {
    const { still, meshes, thing, floats } = setUp();
    const glass = { ...triangle, faceAlphas: Int8Array.of(100) };
    still.add(thing("Window", 0, glass));
    still.add(thing("Puddle", 3, glass));
    still.add(thing("Window", 5, glass));
    still.add(thing("Window", 1));

    const objects = still.write();
    expect(objects.map(({ name, location }) => [name, location])).toEqual([
        ["See-through objects", [2, 2, -4]],
        ["Window", [6, 2, -4]],
        ["Window", [1, 0, 0]],
    ]);
    const { vertices } = meshes.meshes[objects[0].mesh];
    expect(floats(vertices).slice(0, 3)).toEqual([-2, -2, 4]);
});

it("leaves out what has nothing to show", () => {
    const { still, thing } = setUp();
    still.add({ ...thing("Nothing", 0), model: undefined });
    expect(still.write()).toEqual([]);
});
