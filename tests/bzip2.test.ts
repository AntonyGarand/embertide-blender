import { describe, expect, it } from "vitest";

import { decompressBzip2 } from "../exporter/src/bzip2";

/** Made with Python's bz2 from `CONTENT`, without the first four bytes. */
const COMPRESSED =
    "MUFZJlNZCip5nwAAbH////////////////////////////////////////////+wAPtMIAAAAAAAAAACYAAA" +
    "AAAAAAABMAAAAAAAAAAAAAAAAAAJgJhAAAAAAAAAAAAAAAAAAAAAACYBMAAAAAAAAAAAAAAJgACYADVKemlA" +
    "9ExNMJiGE00wRhMBNMhoxMJgmAgw0RgTBGjBGTRoZMRkaaMmjTAIZGJphMmJpkyYTTEyaYjTRiaGjCMRhINC" +
    "SxRfSaXTafUGDU21JucHOqOtWdnh6faw/QEHW67XoSWZAD8ACSHoBG2KOUlRWWFrKXl5gHgAAYiBkZmhqbG5" +
    "wcnR2eHp8foCChIaIioyOkJKUlpianJ6goqSmqKu/aGlqa2xtbuBweFw29wcVUjO3JIMv4HEAewCgXA4pTwA" +
    "HZfd9wAHgu8vXGMAPb4AblgGUs+vxQD+dAEEkaBoAdnHIgOTyoGCg4SF5fMhofmxELDQ8RExUXGRsdHyEjJS" +
    "cpKy0vMTM1Nzk7PT9BQ0VHSUtNT1FTVVdZW11fYWNlZ2lrbW9xc3V3eXt9f4GDhYeJi42PkZOVl5mbnZ+ho6" +
    "Wnqautr7Gztbe5u72/wcPFx8nLzc/R09XX2dvd3+Hj5ef+9PX29/j5iPqc//3+fou5IpwoSAUVPM+A==";
const CONTENT = Buffer.concat([
    Buffer.from("the cat sat on the mat, ".repeat(4) + "a".repeat(300)),
    Buffer.from(Array.from({ length: 256 }, (_, i) => i)),
]);

describe("decompressBzip2", () => {
    const data = Buffer.from(COMPRESSED, "base64");

    it("undoes words, runs and every byte there is", () => {
        expect(Buffer.from(decompressBzip2(data, CONTENT.length))).toEqual(CONTENT);
    });

    it("can stop early", () => {
        expect(Buffer.from(decompressBzip2(data, 7))).toEqual(CONTENT.subarray(0, 7));
    });

    it("tells when data is missing", () => {
        expect(() => decompressBzip2(data, CONTENT.length + 1)).toThrow("ends early");
    });
});
