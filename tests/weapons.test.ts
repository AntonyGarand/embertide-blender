import { describe, expect, it } from "vitest";

import { UNARMED, weaponOf } from "../exporter/src/stage/weapons";

const [STAFF, THROWN, TWO_HANDED, UNKNOWN] = [1, 24, 61, 99999];
const of = (name: string, category: number) => weaponOf({ name, category });

describe("weapons", () => {
    it("are bare hands without one, or with something that isn't one", () => {
        expect(weaponOf(undefined)).toBe(UNARMED);
        expect(of("Cabbage", UNKNOWN)).toBe(UNARMED);
    });

    it("fight as others of their category", () => {
        expect(of("Rune 2h sword", TWO_HANDED).attacks).toEqual({ crush: 406, other: 407 });
        expect(of("Staff of air", STAFF).power).toBeUndefined();
    });

    it("can have animations of their own", () => {
        expect(of("Elder maul", TWO_HANDED).attacks.other).toBe(7516);
        expect(of("Harmonised nightmare staff", STAFF).attacks.other).toBe(4505);
    });

    it("throw what they are made of", () => {
        const effect = (name: string) => of(name, THROWN).projectile?.effect;
        expect(effect("Bronze dart")).toBe(226);
        expect(effect("Dragon dart(p++)")).toBe(1122);
        expect(effect("Rune knife")).toBe(218);
        expect(effect("Rune thrownaxe")).toBe(41);
        expect(of("Toxic blowpipe", THROWN).attacks.other).toBe(5061);
    });

    it("can have a spell of their own", () => {
        const trident = of("Trident of the swamp (e)", STAFF);
        expect(trident.power).toBeDefined();
        expect([trident.cast, trident.projectile, trident.impact].map((e) => e?.effect)).toEqual([
            665, 1040, 1042,
        ]);
    });
});
