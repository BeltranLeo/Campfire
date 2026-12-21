---
name: Campfire
description: Peer-to-peer Bitcoin Cash for fiat money, held by a contract anyone can check.
colors:
  brasa: "#c94f14"
  brasa-hover: "#b5480f"
  brasa-glow: "#f07a2e"
  brasa-text: "#a8460f"
  brasa-soft: "#f9a86b"
  night: "#0b1733"
  night-deep: "#07122a"
  night-slate: "#5b6785"
  night-mist: "#8a96b3"
  pearl: "#f4f3ee"
  ivory: "#f8f7ec"
  white: "#ffffff"
  cool-grey: "#e8eaf0"
  control-line: "#c9cedb"
  escrow-blue: "#2662af"
  escrow-fill: "#357bc3"
  escrow-wash: "#e6f0fa"
  escrow-sky: "#6bb2de"
  chain-green: "#067a5a"
  chain-fill: "#0ac18e"
  chain-wash: "#e3f8f1"
  chain-mint: "#a6e8ce"
  amber: "#8a5a00"
  amber-fill: "#f5a92e"
  amber-wash: "#fdf5dc"
  arbiter-violet: "#713c9b"
  arbiter-wash: "#f0e9f8"
  arbiter-lilac: "#b18ad8"
  alert: "#b42a45"
  alert-fill: "#d6334f"
  alert-wash: "#fce7eb"
  alert-rose: "#f07d8f"
typography:
  display:
    fontFamily: "Rubik, Figtree, system-ui, sans-serif"
    fontSize: "clamp(30px, 14px + 2.2vw, 44px)"
    fontWeight: 700
    lineHeight: 1.08
    letterSpacing: "-0.02em"
  figure:
    fontFamily: "Rubik, Figtree, system-ui, sans-serif"
    fontSize: "clamp(30px, 8.5vw, 40px)"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.02em"
    fontFeature: "\"tnum\""
  title:
    fontFamily: "Rubik, Figtree, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: "28px"
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Rubik, Figtree, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "28px"
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Figtree, system-ui, -apple-system, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: "24px"
  body-sm:
    fontFamily: "Figtree, system-ui, -apple-system, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "20px"
  small:
    fontFamily: "Figtree, system-ui, -apple-system, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "18px"
  label:
    fontFamily: "Figtree, system-ui, -apple-system, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: "16px"
    letterSpacing: "0.06em"
  data:
    fontFamily: "Geist Mono, ui-monospace, Menlo, monospace"
    fontSize: "15px"
    fontWeight: 500
    lineHeight: "20px"
    fontFeature: "\"tnum\""
rounded:
  sm: "8px"
  md: "12px"
  lg: "16px"
  card: "18px"
  xl: "20px"
  pill: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
  "10": "40px"
  "12": "48px"
  "16": "64px"
components:
  button-primary:
    backgroundColor: "{colors.brasa}"
    textColor: "{colors.white}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 22px"
    height: "48px"
  button-primary-hover:
    backgroundColor: "{colors.brasa-hover}"
    textColor: "{colors.white}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.night}"
    rounded: "{rounded.md}"
    padding: "0 22px"
    height: "48px"
  button-danger:
    backgroundColor: "{colors.alert}"
    textColor: "{colors.white}"
    rounded: "{rounded.md}"
    padding: "0 22px"
    height: "48px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.night-slate}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "40px"
  input:
    backgroundColor: "{colors.white}"
    textColor: "{colors.night}"
    rounded: "{rounded.md}"
    padding: "12px"
  segmented-option-selected:
    backgroundColor: "{colors.night}"
    textColor: "{colors.pearl}"
    rounded: "9px"
  tag-on-chain:
    backgroundColor: "{colors.chain-wash}"
    textColor: "{colors.chain-green}"
    rounded: "{rounded.pill}"
    padding: "4px 10px"
  card:
    backgroundColor: "{colors.white}"
    rounded: "{rounded.card}"
    padding: "12px 16px"
  step-card-head:
    backgroundColor: "{colors.night}"
    textColor: "{colors.pearl}"
    rounded: "{rounded.xl}"
    padding: "16px 20px 20px"
  step-card-body:
    backgroundColor: "{colors.white}"
    textColor: "{colors.night}"
    padding: "20px"
---

# Design System: Campfire

## Overview

**Creative North Star: "The Glass Vault"**

Campfire's escrow is a contract that protects the coins and that anyone can see into. The interface takes that literally. Night blue and glass carry what the contract and the trade say: where the money stands, whose turn it is, how long is left. Ivory and white carry what the person does: an amount to type, a choice, one button. A trade step reads top to bottom as the vault and then the hand on it.

The world comes from the landing page that Aye designed, and the app shares its palette, its night glass header and footer, its Rubik titles and its soft-shadowed white cards. Inside the app the treatment is quieter than on the landing page, because these are working screens. The people who use them handle money but may never have used a cryptocurrency. Density is low: one decision and one primary button per screen, everyday words, and the technical layer (transactions, keys, the arbiter) folded into Details but never hidden from whoever looks for it.

Every colour has one meaning, and the honesty marks (real on mainnet or not, signs in the wallet or not) are always visible, in shape and words as well as hue. Light is the default: ivory pages under a night header and footer. When the system asks for dark, the pages turn night (`--bg` noche-900, cards noche-800) with the kit's dark semantic values in `tokens.css`; night surfaces stay night in both themes. There is no switch in the app yet, and the landing page keeps its own fixed look.

**Key Characteristics:**
- Night blue for state, ivory and white for action, in that order on every trade step.
- Brasa orange is the only warm accent and means "your next step".
- The brand gradient appears only as progress already made (the step rail) and in the logo. One exception, in Aye's approved landing page: two display lines carry gradient text, the last word of the hero title (the warm half, yellow to coral) and the second line of the phrase on the glass banner (pearl to blue to green). Nowhere else, and never in the app.
- Amounts and identifiers are data: Geist Mono with tabular figures.
- A trade step, its figure and its main button fit a 375 × 667 viewport.

## Colors

A night-and-ivory ground with one warm accent and five semantic families, each with a strong ink, a fill and a pale wash.

### Primary
- **Brasa** (#c94f14): the primary button and the step that is yours. White on it reads at about 4.6:1. Hover deepens to Brasa Hover (#b5480f).
- **Brasa Glow** (#f07a2e): the current-step marker on a light ground and the bar under the active nav link. Never behind white text.
- **Brasa Ink** (#a8460f): Brasa used as text, for a current step's label on white.
- **Brasa Soft** (#f9a86b): "Your turn" and the current rail segment on night blue.

### Secondary
- **Escrow Blue** (#2662af): information and waiting. Links, focus rings, the contract working, the other person's turn. Its fill (#357bc3) marks off-chain steps done; its wash (#e6f0fa) tints escrow notices; Escrow Sky (#6bb2de) carries it on night blue.
- **Chain Green** (#067a5a): verified on the network. The "on mainnet" tag, explorer links, confirmed steps. Fill #0ac18e, wash #e3f8f1, Chain Mint (#a6e8ce) on night blue.

### Tertiary
- **Amber** (#8a5a00): a deadline or something to check. Countdowns and attention notices. Amber Fill (#f5a92e) is the countdown on night blue; Amber Wash (#fdf5dc) tints notices.
- **Arbiter Violet** (#713c9b): a dispute. Wash #f0e9f8; Arbiter Lilac (#b18ad8) on night blue.
- **Alert** (#b42a45): irreversible or dangerous. Release and cancel buttons, errors. Fill #d6334f, wash #fce7eb, Alert Rose (#f07d8f) for a countdown in its last 20 % on night blue.

### Neutral
- **Night** (#0b1733): body text, the step card's head, the selected segment.
- **Night Deep** (#07122a): the footer.
- **Night Slate** (#5b6785): muted text, hints, placeholders.
- **Night Mist** (#8a96b3): muted text on night blue.
- **Pearl** (#f4f3ee): text on night blue.
- **Ivory** (#f8f7ec): the page ground, wells and input add-ons.
- **White** (#ffffff): cards, fields, the light body of a step card.
- **Cool Grey** (#e8eaf0): hairline borders and dividers.
- **Control Line** (#c9cedb): the edge of fields, input groups and secondary buttons.

### Named Rules
**The One Meaning Rule.** Brasa is your turn, blue is waiting or information, green is on-chain, amber is time, violet is the arbiter, red is irreversible. A colour never takes another family's job, and no state relies on hue alone: a dot, an icon or a word goes with it.

**The Honesty Rule.** "Real on mainnet" is a solid green dot and the words; "nothing on-chain yet" is a hollow dot. Simulated content, wherever it appears, is marked as simulated. These marks stay visible even when the technical details are folded.

## Typography

**Display Font:** Rubik (with Figtree, system-ui)
**Body Font:** Figtree (with system-ui, -apple-system)
**Data Font:** Geist Mono (with ui-monospace, Menlo)

**Character:** Rubik's rounded, slightly heavy forms give titles and figures a friendly weight; Figtree keeps running text plain and legible; Geist Mono makes every amount, hash and countdown read as data that lines up.

### Hierarchy
- **Display** (700, clamp(30px, 14px + 2.2vw, 44px), 1.08, −0.02em): page titles outside a trade, one size on every page, scaled by the viewport.
- **Figure** (600, clamp(30px, 8.5vw, 40px), 1.1, tabular): the one amount a step turns on, in the step card's head.
- **Title** (600, 22px/28px): a step's title, which is the page's heading on a trade.
- **Headline** (600, 20px/28px): section and sheet headings, empty-state titles.
- **Body** (400, 16px/24px): running text; buttons use Figtree 600 at 15px.
- **Body small** (400, 14px/20px): text that supports a line above it: the note under the step's figure, offer payment methods, the wallet menu's links, the footer, compact buttons.
- **Small** (400, 13px/18px): hints, notes under buttons, secondary lines.
- **Label** (600, 12px/16px, 0.06em, uppercase): table headers, footer column titles.
- **Data** (500, 15px/20px, tabular): amounts in tables and fields; hashes at 13px/18px.

### Named Rules
**The Data Is Mono Rule.** Amounts, addresses, transaction ids and countdowns use Geist Mono with tabular figures; words never do.

**The Plain Words Rule.** Titles say what the step is about in everyday words ("Send the payment"); protocol terms live in Details.

## Layout

The app column is narrow: 480 px of content with 16 px margins on a phone, a 1112 px site column for wide pages, and up to 1040 px for a trade, where the step card and a 360 px support column (chat and details) sit side by side from 960 px. Below that the support column becomes two buttons under the card that open a full-screen sheet.

The spacing scale runs 4, 8, 12, 16, 20, 24, 32, 40, 48, 64. Groups are tight (8–12 px inside a field or card section) and separated generously (16–24 px between blocks). The header nav gives way at 720 px: below it, with a wallet, a three-item bottom nav replaces it; a step card's actions stack to full width below a 560 px column.

### Named Rules
**The One Screen Rule.** On a 375 × 667 viewport, a step's head, its content and its main button with the note under it end above the fold. What does not fit moves into Details or into a sub-step; it is never deleted.

**The One Brasa Rule.** One primary button per screen. Other actions are secondary, ghost, or behind "Something wrong?".

## Elevation & Depth

Depth is soft and ambient. White cards sit on ivory with a low, diffuse shadow; the header and footer are night glass with a background blur; sheets float on a dark scrim. Nothing uses hard offset shadows or coloured halos.

### Shadow Vocabulary
- **Card** (`box-shadow: 0 1px 2px rgba(11,23,51,.05), 0 10px 30px rgba(11,23,51,.08)`): cards, the step card and the support column.
- **Primary button** (`box-shadow: 0 6px 18px rgba(201,79,20,.28)`): the one Brasa button, so it reads as the next step.
- **Sheet** (`box-shadow: 0 24px 60px -20px rgba(7,18,42,.55)`): modal sheets over a `rgba(7,18,42,.55)` scrim.
- **Glass edge** (`box-shadow: inset 0 1px 0 rgba(255,255,255,.1)`): the top edge of the step card's night head, the vault's glass.

### Named Rules
**The Glass Is For The Vault Rule.** Night glass and blur belong to the header, the footer, the wallet menu and the step card's head. Never behind forms, long tables or much text.

## Shapes

Gently rounded, never sharp and never pill-shaped except for tags and badges. Controls and inputs use 12 px; cards 18 px; the step card 20 px; segmented options 9 px inside a 12 px track; tags, pills and badges are full pills. Borders are hairlines in Cool Grey; fields, input groups and secondary buttons take the slightly stronger Control Line edge. Icons are Aye's line icons: a 2 px round stroke, no fill.

## Components

### Buttons
Confident and plain: a solid fill or a hairline, 48 px tall, Figtree 600 at 15 px.
- **Shape:** 12 px corners; 40 px tall in the small size.
- **Primary:** Brasa with white text and its soft orange shadow; hover Brasa Hover; a 1 px press-down on active.
- **Secondary:** transparent with a Control Line edge and Night text; hover a faint night tint.
- **Danger:** Alert with white text, for release and cancel, which cannot be undone.
- **Ghost:** no edge, Night Slate text, for "Not yet", "Decline", "Withdraw request".
- **Notes:** a button that opens the wallet carries "Signs in your wallet" with a wallet icon under it; others may say "No signature needed". Inside a step, a long label wraps to two lines instead of pushing past the card.

### Step Card (signature component)
The vault on every trade step, on taking an offer and on creating one.
- **Head:** night (#0b1733) with a glass top edge; the four-step rail (done segments show a slice of the brand gradient, the current one the turn's colour), "Your turn · Name" in the turn's colour with the honesty tag on the right, the title, the large figure with a note, and one status line (dot, state, compact countdown).
- **Body:** white, 20 px padding (16 px on a phone): an alert first if something is wrong, then the step's content, the actions, and a quiet footer (the problem sheet, a way back).
- **Sub-steps:** a later screen of the same step replaces "Your turn" with "← Back"; the sub-step is kept per trade and state for the tab.

### Status Line
One line of state in the step head: a coloured dot (green checked, blue waiting, amber attention, rose danger), the state in Pearl, and the countdown in Amber Fill on the right. A problem keeps its full notice in the body; only the state is announced to screen readers, never the ticking countdown.

### Cards / Containers
- **Corner Style:** 18 px.
- **Background:** white on ivory; wells are ivory on white.
- **Shadow Strategy:** the Card shadow.
- **Border:** a Cool Grey hairline.
- **Internal Padding:** 12–16 px; sections divided by hairlines.

### Inputs / Fields
- **Style:** white, 12 px corners, Control Line edge, 12 px padding; amounts in Geist Mono. An input group carries an ivory add-on with the unit (ARS, BCH).
- **Focus:** a 2 px Escrow Blue outline, 2 px offset.
- **Error / Disabled:** the edge and the hint turn Alert; the hint names the limit or the fix. Disabled controls drop to 50 % opacity.

### Segmented Control
A white track with a hairline; the chosen option is filled night with pearl text (ARS | BCH, Buy | Sell, market | fixed).

### Tags and Pills
Soft-filled pills with a small dot and no outline: tone colours for state pills; the on-chain tag in Chain Wash with Chain Green; off-chain with a hollow dot and a Control Line edge.

### Notices
Rounded 14 px, an icon and a title in the family colour, then what to do. Without a tone a notice is information, and information is blue.

### Navigation
- **Header:** night glass, logo on the left, links on the right in Pearl at 82 % (Figtree 500, 15 px), the active one white with a Brasa Glow bar under it; the wallet button outlined in pearl.
- **With a wallet:** Offers, Trades and How it works; Home is the logo. Trades counts the trades waiting for you plus unread messages.
- **Phone with a wallet:** a glass bottom nav with Home, Offers and Trades, icons over labels.
- **Footer:** Night Deep, three columns of links and a bottom row with language, alerts and technical details.

## Do's and Don'ts

### Do:
- **Do** put state in the step card's night head and action in its white body.
- **Do** keep one Brasa button per screen (#c94f14 with white text).
- **Do** show the honesty tag and the signing note on every step, even when Details are folded.
- **Do** move information that does not fit into Details or a sub-step, and check the 375 × 667 budget again.
- **Do** set amounts, hashes and countdowns in Geist Mono with tabular figures.
- **Do** give every state a shape or a word besides its colour.

### Don't:
- **Don't** use the brand gradient on text, buttons or backgrounds; it marks progress made and the logo only. The landing page's two gradient display lines (hero title, glass banner phrase) are the one exception.
- **Don't** put glass or blur behind forms, tables or long text.
- **Don't** put white text on Brasa Glow (#f07a2e): it reads at 2.8:1.
- **Don't** let a colour change family: blue never means "act now", Brasa never means "waiting".
- **Don't** show sats in the interface: amounts are in BCH.
- **Don't** present anything simulated as real.
