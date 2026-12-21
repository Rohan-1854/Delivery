---
name: delivery-motion-ui
description: Design and animate the Dellivery NDR console and customer chat. Use when restyling a screen, choosing colours or type, drawing scenes, or adding motion to this project.
---

# Delivery motion UI

The product's story is one moment: a failed delivery gets rescued. Every picture and animation should help people see that moment, or find the chat that needs them.

## Order of work
1. **Name the direction in one sentence** and take it from the world of deliveries: roads, parcels, labels, boards, trucks. If the sentence would suit any other app, pick again.
2. **One picture.** It fills 35 to 55% of the first screen and shows real state, such as where deliveries are.
3. **One signature moment.** The rescue gets the biggest animation. Everything else stays quiet.
4. **Then the tool.** The list, the chat and the takeover button must be easier to use than before, not only prettier.
5. **Look at it** at 1400, 1024 and 390 px wide, and with reduced motion on. Fix what you see.

## Colour
- One dominant field, one support, one sharp accent. The accent marks only what needs action.
- Status always has words as well as colour: booked, needs desk, waiting, opted out, returned.
- Body text needs 4.5:1 contrast. Check text on coloured fields first; that is where it fails.
- Avoid the stock looks: purple gradients, navy with neon, cream with a serif, grey cards on pale grey.

## Type
- One display face with character and one plain face for reading. Load at most two families.
- Hindi and Tamil appear in every list, so the stack must end with Noto Sans Devanagari, Noto Sans Tamil or a system font that has both. Give those scripts a line height of at least 1.5.
- Numbers that change use `font-variant-numeric: tabular-nums`, so they don't jump.

## Motion
| Moment | Pattern | Time |
|---|---|---|
| Press, hover, select | small move or colour change | 100 to 200 ms |
| New message | rise 8 px and fade in, from the sender's side | 220 ms |
| Agent is working | three dots, only while a request is open | until it answers |
| List changes order | FLIP: measure, move, animate the difference | 300 ms |
| Number changes | roll the digits | 500 ms |
| Delivery rescued | the signature moment | 800 to 1400 ms, once |
| Scene in the background | slow loop, one or two objects | 8 to 30 s |

- Animate only `transform` and `opacity`. Never animate blur, filters, width or top.
- Enter with ease-out. Leave faster than you enter.
- Nothing may block typing or clicking while it plays.
- Pause loops when the tab is hidden or the scene is off screen.
- Under `prefers-reduced-motion: reduce`, show the final state at once.
- Tie motion to real events. A pulse on something that isn't happening is a lie.

## Which tool
- **CSS** for loops, presses, message entry, offset paths. Start here.
- **Web Animations API** for the signature moment and FLIP. No library needed.
- **Canvas** for more than about 60 moving things. Cap pixel ratio at 2.
- **SVG** for scenes. Few confident shapes, one light direction, far layers paler.
- **GSAP or Motion** only when a sequence has more than about five linked steps.
- **Three.js** only if the chosen direction is truly 3D. It costs far more to download than this whole app.

## Never
- Emoji as icons, invented figures, decorative charts, or an invented street map shown as real.
- Hiding the demo-data label, the STOP state or an error behind an effect.
- A look that makes the desk slower. A person must find the next chat within two seconds.

## Check before shipping
- [ ] No sideways scroll at 390 px. Tap targets are at least 44 px.
- [ ] Keyboard focus is visible on every control.
- [ ] Hindi and Tamil text is not clipped.
- [ ] Reduced motion works and nothing is missing.
- [ ] Taking over a chat still takes one click.

## Sources
Written for this project after reading these public projects on 21 Dec 2026. No code or text was copied.
- [animation-handbook](https://github.com/matinmonshizadeh/animation-handbook) (MIT): 176 techniques in seven groups.
- [effect-atlas](https://github.com/effect-atlas/effect-atlas): web motion effects in plain JavaScript.
- [frontend-design](https://github.com/Ilm-Alan/frontend-design) (MIT): commit to one direction.
- [no-slop-ui](https://github.com/LeoStehlik/no-slop-ui) (MIT): keep operational screens usable.
- [oil-ui](https://github.com/oil-oil/oil-ui) and [oil-motion](https://github.com/oil-oil/oil-motion) (MIT): compare directions side by side; choose what drives the motion.
- [awesome-motion-design-agent-skills](https://github.com/frankxai/awesome-motion-design-agent-skills) (CC0): index of motion skills.
- The installed `ui-ux-pro-max` skill: accessibility, touch and timing rules.
