---
version: alpha
name: Workbench
description: A calm, dark graphite workspace for people who work beside coding agents.
colors:
  primary: "#ECEDEF"
  on-primary: "#17181B"
  window: "#1D1E22"
  pane: "#17181B"
  card: "#26272C"
  card-raised: "#2A2B31"
  hover: "#303137"
  selected: "#3A3C43"
  control-edge: "#7A7C84"
  text:
    primary: "#ECEDEF"
    strong: "#C4C6CC"
    secondary: "#9A9CA3"
    faint: "#909299"
  state:
    asks: "#F2B33D"
    working: "#39C5B0"
    ready: "#4FA3FF"
    failed: "#FF7A6B"
    done: "#A3A5AC"
  diff:
    added: "#3FB27F"
    added-fill: "#1D312B"
    removed: "#FF7A6B"
    removed-fill: "#372626"
typography:
  heading:
    fontFamily: IBM Plex Sans
    fontSize: 15px
    fontWeight: 600
    lineHeight: 22px
  conversation:
    fontFamily: IBM Plex Sans
    fontSize: 15px
    fontWeight: 400
    lineHeight: 22px
  interface:
    fontFamily: IBM Plex Sans
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
  interface-strong:
    fontFamily: IBM Plex Sans
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
  meta:
    fontFamily: IBM Plex Sans
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
  code:
    fontFamily: IBM Plex Mono
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
rounded:
  sm: 8px
  md: 12px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  row: 10px
  md: 12px
  lg: 16px
  pane: 28px
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  surface-exit:
    duration: 120ms
    delay: 0ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
components:
  window:
    backgroundColor: "{colors.window}"
    textColor: "{colors.text.secondary}"
    typography: "{typography.interface}"
  pane:
    backgroundColor: "{colors.pane}"
    textColor: "{colors.text.primary}"
    rounded: "{rounded.md}"
  tab-open:
    backgroundColor: "{colors.pane}"
    textColor: "{colors.text.primary}"
    typography: "{typography.interface-strong}"
    rounded: "{rounded.sm}"
  row-selected:
    backgroundColor: "{colors.card-raised}"
    textColor: "{colors.text.primary}"
    rounded: "{rounded.sm}"
    height: 32px
  row-hover:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.text.primary}"
    rounded: "{rounded.sm}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.interface-strong}"
    rounded: "{rounded.sm}"
    height: 28px
  button-secondary:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.text.primary}"
    typography: "{typography.interface-strong}"
    rounded: "{rounded.sm}"
    height: 28px
  message-own:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text.primary}"
    typography: "{typography.conversation}"
    rounded: "{rounded.md}"
  message-agent:
    backgroundColor: "{colors.pane}"
    textColor: "{colors.text.strong}"
    typography: "{typography.conversation}"
  request-card:
    backgroundColor: "{colors.card-raised}"
    textColor: "{colors.text.primary}"
    rounded: "{rounded.md}"
    padding: 16px
  request-label:
    backgroundColor: "{colors.card-raised}"
    textColor: "{colors.state.asks}"
    typography: "{typography.meta}"
  badge-asks:
    backgroundColor: "{colors.state.asks}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.full}"
  mark-working:
    backgroundColor: "{colors.pane}"
    textColor: "{colors.state.working}"
  mark-ready:
    backgroundColor: "{colors.pane}"
    textColor: "{colors.state.ready}"
  mark-failed:
    backgroundColor: "{colors.pane}"
    textColor: "{colors.state.failed}"
  mark-done:
    backgroundColor: "{colors.pane}"
    textColor: "{colors.state.done}"
  diff-added:
    backgroundColor: "{colors.diff.added-fill}"
    textColor: "{colors.text.strong}"
  diff-removed:
    backgroundColor: "{colors.diff.removed-fill}"
    textColor: "{colors.text.strong}"
  diff-count-added:
    backgroundColor: "{colors.pane}"
    textColor: "{colors.diff.added}"
  diff-count-removed:
    backgroundColor: "{colors.pane}"
    textColor: "{colors.diff.removed}"
  metadata:
    backgroundColor: "{colors.window}"
    textColor: "{colors.text.faint}"
    typography: "{typography.meta}"
  switch-off:
    backgroundColor: "{colors.control-edge}"
    size: 16px
---

# Workbench

## Overview

Workbench is the look of a quiet tool room. A person keeps it open all day beside several agents, so the interface recedes and the work stays in front. It is dense, precise and even in tone. It is not playful, and it does not decorate.

Two ideas carry it:

- **Colour means state.** Everything at rest is grey. When a colour appears, something waits, works, is ready or failed.
- **Surfaces, not lines.** Panes are darker than the window around them and stand apart by gaps.

The look is dark only. It applies to Pi Roam and to every plugin drawn in it. It never changes structure, behaviour or text.

## Colors

The greys are cool graphite in small steps. From back to front:

- **Window (#1D1E22):** the ground, also under the sidebar and the tabs.
- **Pane (#17181B):** where work happens: conversation, terminal, changes. Darker than the window.
- **Card (#26272C) and raised card (#2A2B31):** what lies on a pane or floats above it.
- **Hover (#303137) and selected (#3A3C43):** fills of controls. A selected row in a list takes the raised card's colour, which is quieter.

Text has four strengths. **Primary (#ECEDEF)** is for names, headings and a person's own words, **strong (#C4C6CC)** for agents' prose and code, **secondary (#9A9CA3)** for labels, and **faint (#909299)** for metadata such as ages and counts.

The primary colour is that same light grey. The most important button is light on dark, not coloured.

Each state colour has one meaning:

| Colour | Meaning |
| --- | --- |
| Amber (#F2B33D) | An agent waits for a person |
| Teal (#39C5B0) | An agent works |
| Blue (#4FA3FF) | Something is ready or new, or a link |
| Red (#FF7A6B) | A step failed, or removed lines |
| Grey (#A3A5AC) | Done |
| Green (#3FB27F) | Added lines, nothing else |

Text reaches at least 4.5:1 on its background, controls and focus rings 3:1. Secondary and faint text are too weak on the selected fill (#3A3C43): use strong text there.

## Typography

**IBM Plex Sans** sets the interface and the conversation, **IBM Plex Mono** code, diffs and terminals. Both ship with the plugin. Nothing loads from another host.

- **Conversation, 15px:** what people and agents write to each other, both at the same size, and the draft in the message box.
- **Interface, 13px:** rows, tabs, buttons, menus and steps.
- **Meta, 12px:** section labels, ages, branches and counts.
- **Code, 13px**, in the monospaced face.

There are two weights. Semibold (600) marks a name, a heading, a button or the selected row. Everything else is regular. Hierarchy comes from weight and grey, rarely from size.

On touch screens, controls and fields use at least 16px, because iOS zooms into a field with smaller text.

## Layout

The window holds a sidebar, a strip of tabs and one or more panes. Gaps of 8px separate the panes. A row's contents are 10px apart, and a list row is 32px high with 10px at each side. The conversation has 28px at its sides, tool panes 16px.

Keep a line of prose near 620px and let a pane grow around it. On a phone there is one pane, and it reaches the screen's edges.

## Elevation & Depth

Depth comes from tone. A card is lighter than its pane and has no border or shadow.

Only what floats has a shadow: menus, popovers and dialogs use `0 12px 32px rgb(0 0 0 / 0.45)`. Dialogs also dim the page behind them.

People who ask their system for more contrast get lines back: tabs then have an edge. In forced colours, panes have one too.

## Shapes

- **8px:** controls, rows, tabs and menus.
- **12px:** panes and cards.
- **Full:** badges, avatars and the working ring only.

A small part needs a smaller radius, or it turns into a circle: a 16px checkbox takes 4px. Colour that fills a card to its edge follows the card's corners.

## Motion

Motion explains a change and then stops. Hover and selection take 120ms. Menus and dialogs arrive within 200ms, decelerating, and leave faster. The only thing that loops is the ring of a working agent.

Animate `transform` and `opacity`, not size or position. With `prefers-reduced-motion`, nothing moves and the ring stands still.

## Voice & Content Strategy

Workbench writes no text of its own, and Pi Roam and each plugin keep their words. For text in a new plugin:

- **Tone:** plain and calm. No exclamation marks and no jokes in a state that needs attention.
- **Capitalization:** sentence case everywhere.
- **Buttons:** a verb that names the outcome: "Approve", "Commit and push". Not "OK".
- **State:** say who waits for whom: "Asks you", "2 need you".

## Components

- **Tabs:** the open tab has its pane's colour, so the two read as one surface. Other tabs have no fill. The open tab is semibold. Its title is secondary grey while another pane has the focus, so a person sees where they type.
- **List rows:** a state mark, the name, a short task in secondary grey, and the age at the end.
- **Buttons:** one primary button per card at most. The others are secondary, or text alone in a toolbar. Every button has a visible focus ring: 2px, #ECEDEF, 2px away.
- **Messages:** a person's own message is a card at the end side. An agent's prose stands on the pane without a card.
- **Request card:** the amber label, the question in semibold, its consequence in secondary grey, then the buttons.
- **Diffs:** the line's text stays grey. A faint green or red fill marks the change, and the sign repeats it.
- **Working ring:** 2px, teal, open at one side.

## Do's and Don'ts

- Do set Pi Roam's `--semantic-*` tokens first, and add a rule only for what tokens can't say.
- Do use those tokens in a plugin, so it follows Workbench, Pi Roam's own look and any palette. Don't write this file's hex values into another plugin.
- Do select by `data-*` attributes and roles. Don't select by generated class names.
- Do pair each state colour with a mark or a word. Don't let colour carry the meaning alone.
- Don't use a state colour for decoration, branding or a plain button.
- Don't separate panes with lines.
- Don't hide a control to make a screen calmer.
- Don't load fonts, images or scripts from another host.
