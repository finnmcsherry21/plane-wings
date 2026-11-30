# Wing Atlas

An interactive field guide to a Boeing airliner wing. Orbit a **737-800** or **787-8**, tap any part, and move through a flight from taxi to landing rollout.

Live site: [https://finnmcsherry21.github.io/plane-wings/](https://finnmcsherry21.github.io/plane-wings/)

The model is drawn in the browser with [Three.js](https://threejs.org/). There is no build step and no API key. Everything the page needs is in this repository, so it still opens on a laptop with no network once the files are local.

## Look around

- A short **welcome** on the first visit offers three ways in: meet the airplane, fly a flight, or browse every part. Add `?nowelcome` to the URL to skip it.
- **About the 737-800 / 787-8** (top right, or the first chip) opens an overview: key numbers and what sets that wing apart from the other type.
- The **stat strip** above the chips labels everything: phase, angle of attack, speed, altitude, lift coefficient, and lift as a share of maximum takeoff weight. Hover a stat for what it means.
- **Drag** orbits the wing. **Pinch** zooms the model, not the page. Two fingers pan.
- The bottom bar is the thumb zone: **737 / 787**, **L / R** (red left, green right), the phase, and **Tools**. The chip row above it jumps to a part.
- A part card opens as a bottom sheet about half the screen tall on a phone, or as a side panel on a wide screen. Drag the handle up to read more, or down to close it. The wing stays in view beside or above the card. Each card ends with related parts and previous/next buttons, and a part that is only on the other airplane offers a one-tap switch.
- The phase panel explains what the wing is doing in that phase and why, with a live line such as `Flaps 12° · Slats mid · Gear down`.
- The tools panel says what each tool shows, and a **legend** above the bar explains the layers that are switched on.
- **?** opens help in three tabs: how to use the guide, a glossary of the terms the cards use, and notes on how the model is built.
- **737-800 / 787-8** changes sweep, span, tip, engine, and which devices exist. The 737 has Krueger flaps and a split-scimitar winglet. The 787 has a raked tip, a flaperon, chevrons, and fuel jettison.
- **Tap a part**, or open **Parts** and pick from the list. The list is the reliable path on a phone. Each card says what the part is, what it does, when it moves, an approximate size, and a field note.
- The **phase** slider runs taxi, takeoff, climb, cruise, approach, and landing rollout. Flaps, slats, spoilers, gear, and the thrust reverser follow.
- **Airflow** draws streamlines, a wingtip vortex, and a lift arrow. The arrow grows with angle of attack and speed.
- **Pressure** tints the skin: blue where the pressure is lower (usually on top), amber where it is higher.
- **Geometry** labels span, sweep, dihedral, root and tip chord, taper, and aspect ratio, and draws an airfoil section with its camber line.
- **Airfoil** opens the lift equation, `L = ½ ρ v² S CL`, with sliders for angle of attack, true airspeed, and altitude.
- **Stall** pushes the wing past the stall angle so the upper flow lets go and lift falls off.
- **Cutaway** ghosts the upper skin so the fuel volume can be seen.
- **Night** dims the hangar. Strobes double-flash. Landing, turnoff, logo, and inspection lights follow the phase.

Keys, if you have them: `1`–`6` jump phases, `L` / `R` pick a side, `N` toggles night, `G` toggles geometry, `←` / `→` step through parts, `Esc` closes a panel.

## Run it locally

The page is an ES module, so open it from a small static server rather than a `file://` URL.

```bash
python3 -m http.server 8080
```

Then visit [http://127.0.0.1:8080/](http://127.0.0.1:8080/).

## What the numbers are

Sizes on the cards are published figures where those exist, and they are labeled as approximate when they do not.

| | 737-800 | 787-8 |
| --- | --- | --- |
| Span | 34.32 m, 35.79 m with winglets | 60.12 m |
| Quarter-chord sweep | 25.0° | 32.2° |
| Dihedral | 6° | about 6.5° in this model |
| Wing area | 124.6 m² | about 377 m² |
| Aspect ratio | 9.45 | about 9.6 |
| Usable fuel | about 26,020 L | 126,206 L |
| Fan | CFM56-7B, 61 in | GEnx-1B 111 in, or Trent 1000 112 in |

The 3D wing is a tapered, twisted loft, not a Boeing loft drawing. The 737’s published mean aerodynamic chord (3.96 m) is shorter than the pure trapezoid built from the often-quoted root and tip chords, because the real planform is cranked. The geometry panel shows both. Root and tip chords for the 787 are a trapezoid fit.

The lift model is a teaching polar: lift coefficient rises with angle of attack, flaps raise the maximum and lower the stall angle, and past the stall the coefficient breaks. It is not a flight-test curve. Do not use any number on this site to fly, dispatch, or maintain an airplane.

A few small parts (vortex generators, static wicks, the fuel vent) are drawn larger than life so a finger can hit them. The cards say so.

## Deploy

GitHub Pages is built by [`.github/workflows/pages.yml`](.github/workflows/pages.yml) on every push to `main`. The Pages source is GitHub Actions.

## Credits

- [Three.js](https://threejs.org/), MIT, vendored in `js/vendor/`
- Barlow Condensed by Jeremy Tribby, SIL Open Font License, `fonts/OFL-barlow.txt`
- IBM Plex Mono by IBM, SIL Open Font License, `fonts/OFL-plex.txt`
