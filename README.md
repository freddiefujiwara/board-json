# Board JSON

Board JSON is a JSON format for a whiteboard. A board can have text, shapes, and small images.

This format describes what to draw. It does not cover reading a screen, saving or posting data through an API, or user login. Version 1 (`schema: 1`) is for static boards. Version 2 (`schema: 2`) adds more shapes and animation. You can still use version 1.

## Use the npm package

Use Node.js 24 or later. Install the package with npm. The package has no npm dependencies at runtime.

```sh
npm install board-json
```

You can check and normalize a board in Node.js. You do not need a browser or Canvas for this.

```js
import { parseBoard } from 'board-json';

const board = parseBoard('{"schema":1,"demo":true,"objects":[]}');
console.log(board.schema);
```

You can also use CommonJS. Node.js 24 or later can load an ES module with `require`.

```js
const { validateBoard } = require('board-json');
const board = validateBoard({ schema: 1, demo: true, objects: [] });
```

In a browser, use a bundler or another tool that can load the npm package. Draw the board on an HTML Canvas.

```js
import { prepareBoard, renderBoard } from 'board-json';

const prepared = await prepareBoard({ schema: 1, demo: true, objects: [] });
const canvas = document.querySelector('canvas');
renderBoard(canvas, prepared, { elapsedMs: 0 });
```

The package loads images from data URLs inside the board. It does not fetch external URLs, save data, or handle login. The package includes TypeScript types. You can also check a board on a server. The drawing API needs a browser with Canvas support.

## v1: Static boards and positions

A board is a JSON object in UTF-8. It needs these three fields at the top level:

- `schema`: the number `1`.
- `demo`: the boolean value `true`. This value keeps old boards working. It does not allow public access or give permission.
- `objects`: an array of 0 to 50 objects.

Use only made-up data in public examples.

You can add the `orientation` string to set the board size.

- No value or `"landscape"`: 1200 × 675 (16:9).
- `"portrait"`: 675 × 1200 (9:16).

Other values are not valid. The top left corner is `(0, 0)`. The `x` value grows to the right. The `y` value grows down.

The board and the screen can have different orientations. Do not rotate the coordinates to fit the screen. Keep the aspect ratio and fit the whole board on the screen.

The limits for the position values are not the same as the board size. Put each object inside the board. Make sure all lines of text fit too.

## Objects

Each object needs `id`, `type`, `x`, `y`, `w`, and `h`. An `id` has 1 to 40 characters. Use only ASCII letters, digits, underscores, and hyphens. Each `id` must be unique on a board.

Both `x` and `y` are finite numbers from 0 to 1800. Both `w` and `h` are finite numbers greater than 0 and no greater than 1800.

| `type` | What to draw | Meaning of `x`, `y`, `w`, and `h` |
| --- | --- | --- |
| `rect` | A filled rectangle | Top left position, width, and height. |
| `text` | Plain text | Top left position, line wrap width, and font size. `h` is not the height of a text box. The top of the first line is not cut off, even for Japanese text. |
| `line` | A straight line | Start at `(x, y)` and end at `(x + w, y + h)`. Version 1 does not allow zero or negative values for `w` or `h`. |
| `image` | An image inside the board | Top left position, width, and height. It needs `src`. |

- `color` is optional. Use `#RRGGBB` colors. The default is `#214267`. The color is used for rectangles, text, and lines.
- `text` is an optional string. The default is an empty string. It can have up to 200 UTF-16 code units. The text is plain text, not HTML or Markdown. You can also put emoji in `text`.
- An image needs `src`. Use a PNG, JPEG, or WebP Base64 data URL. The limit is 120,000 characters, including the prefix. Do not use external image URLs.
- Later shapes and images appear in front of earlier ones. This format does not define the exact layer order of text with other objects. It also does not define differences between fonts.

## Example

This example shows a light-colored rectangle and text with a made-up inspection result.

```json
{
  "schema": 1,
  "demo": true,
  "objects": [
    {"id": "card", "type": "rect", "x": 60, "y": 60, "w": 460, "h": 120, "color": "#E8F1FB"},
    {"id": "label", "type": "text", "x": 88, "y": 96, "w": 404, "h": 34, "text": "Checks: 2 of 3 done"}
  ]
}
```

## v2: Shapes and animation

Version 2 adds new features to version 1. Use the number `2` for `schema`. The other top-level fields work as before. The position rules, the four v1 object types, colors, text, images, and drawing order also stay the same.

You do not need to change v1 data. If an app does not support v2, it must report that it does not support the board. It must not silently remove objects it does not support.

### New shapes

- `ellipse`: Draw a filled ellipse. Use `x`, `y`, `w`, and `h` to set the box around it. When the width and height are equal, it is a circle. Use `color` as before.
- `polygon`: Draw a filled polygon. Use `x`, `y`, `w`, and `h` to set the box around it. Use `points` to list 3 to 64 corners as `[[u,v],…]`. Each coordinate is a finite number from 0 to 1. The board position of each corner is `(x+u*w, y+v*h)`. The last corner joins the first. The edges must not cross. The polygon must have a non-zero area. Use `color` as before. You can draw triangles, trapezoids, and diamonds with this format.

```json
{"schema":2,"demo":true,"objects":[
  {"id":"circle","type":"ellipse","x":80,"y":80,"w":120,"h":120,"color":"#137C72"},
  {"id":"decision","type":"polygon","x":260,"y":80,"w":180,"h":120,"color":"#334D82","points":[[0.5,0],[1,0.5],[0.5,1],[0,0.5]]}
]}
```

### Animation

Each object can have an `animation` field. It describes how the object looks over time. An object without animation stays still. The format does not run code, fetch external URLs, play audio, or handle user input.

| Field | Meaning |
| --- | --- |
| `durationMs` | Length of one cycle, in milliseconds. An integer from 1 to 60000. |
| `iterations` | Number of cycles. An integer from 1 to 1000, or the string `"infinite"`. The default is 1. |
| `keyframes` | A list of 2 to 64 keyframes. The first `t` is 0. The last `t` is `durationMs`. All times are in milliseconds. Each time must be greater than the previous time. |

Each keyframe needs `t`. The other fields are optional. The first keyframe uses the default values for missing fields. Each later keyframe uses the values from the previous keyframe for missing fields.

| Field | Meaning and default |
| --- | --- |
| `translateX`, `translateY` | Move by this amount in board units. From -1800 to 1800. Default: 0. |
| `scaleX`, `scaleY` | Change the size by this factor. From 0 to 10. Default: 1. |
| `rotation` | Turn clockwise in degrees. From -3600 to 3600. Default: 0. |
| `opacity` | How solid the object looks. From 0 to 1. Default: 1. |
| `src` | Only for image objects. Use an image data URL for this frame. Default: the object's `src`. |

All number values must be finite. Values change at a steady rate between two keyframes (linear interpolation). Image `src` values do not blend. The image changes at the keyframe time. Load all images before the animation starts. Changing an image does not change its position or size.

The center of the change is `(x+w/2,y+h/2)`. For text, use the box based on its position and font size.

Start from the original position. First change the size, then rotate, then move. Apply the opacity value. Do not change other objects or the drawing order.

Time starts at 0 when the board first appears. With repeats, use the time within the current cycle. After the last finite cycle, keep the last keyframe state. Use the same rules to get a still image at time 0.

```json
{"schema":2,"demo":true,"objects":[
  {"id":"eye","type":"ellipse","x":150,"y":100,"w":40,"h":50,"color":"#137C72",
   "animation":{"durationMs":3000,"iterations":"infinite","keyframes":[
      {"t":0,"scaleY":1},{"t":2700,"scaleY":1},{"t":2800,"scaleY":0.1},
      {"t":2900,"scaleY":1},{"t":3000,"scaleY":1}
   ]}}
]}
```

#### Image size limits in animation

Use only PNG, JPEG, or WebP Base64 data URLs, as in v1. Each value can have up to 120,000 characters, including the prefix. Do not use external image URLs, SVG, video, or audio.

Add the lengths of every image object's `src` and every keyframe's `src`. Count each use separately, even for the same image. The total for the entire board must not exceed 2,000,000 characters.

Each image object can have at most 16 keyframes with `src`. Use a few small, compressed images. Reject data that is too large or invalid. Do not cut the data to fit.

### Shared drawing and app-specific output

This format defines drawing data and how to get the board state at any time. Whiteboard and Faceboard can use the same code to get the state and draw it.

Each app controls its own autoplay, stop, display refresh, buttons, saving, and export UI.

In Whiteboard, the PPT button exports the still board at `t = 0`. It does not export the current animation time or the animation itself to PowerPoint. Image export uses the same still state. This is a rule for Whiteboard, not a required export rule for Board JSON.

### Compatibility and tests

- Keep v1 data, output, and tests working.
- Test v2 shapes, keyframes, changes to objects, image changes, input limits, the end of animation, and repeat boundaries.
- Check that Whiteboard PPT export matches the board at time 0, no matter when the animation is playing.
- Check Whiteboard and Faceboard with the same examples.
- Lines that follow moving shapes and user input controls are not part of this format.
