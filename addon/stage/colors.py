"""The colours of the game: 6 bits of hue, 3 of saturation and 7 of lightness."""

import colorsys

HUES, SATURATIONS, LIGHTNESSES = 64, 8, 128


def to_rgb(number: int) -> tuple[float, float, float]:
    """As sRGB."""
    hue, saturation, lightness = number >> 10 & 63, number >> 7 & 7, number & 127
    return colorsys.hls_to_rgb(
        (hue + 0.5) / HUES, lightness / LIGHTNESSES, (saturation + 0.5) / SATURATIONS
    )


def from_rgb(rgb) -> int:
    """The nearest that the game has."""
    hue, lightness, saturation = colorsys.rgb_to_hls(*rgb)
    return (
        _nearest(hue * HUES - 0.5, HUES) << 10
        | _nearest(saturation * SATURATIONS - 0.5, SATURATIONS) << 7
        | _nearest(lightness * LIGHTNESSES, LIGHTNESSES)
    )


def _nearest(value: float, count: int) -> int:
    return max(0, min(count - 1, round(value)))
