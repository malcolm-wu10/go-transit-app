// Vehicle marker shapes, drawn once onto canvases and registered as SDF images so MapLibre can tint them.
// Each marker is two stacked images: the body (tinted with the line/delay colour, outlined for the basemap)
// and a smaller inner glyph (black or white, whichever contrasts with the body colour).
//   train: large round teardrop      bus: smaller rounded square with a pointer
// Vehicles whose direction isn't known yet use the plain circle (train) or rounded square (bus) without the pointer.
const SIZE = 48;

const circle = (c, x, y, r) => {
  c.moveTo(x + r, y);
  c.arc(x, y, r, 0, Math.PI * 2);
};

// Teardrop: a circle whose pointer is tangent to it, so the pointer flows smoothly out of the circle.
const teardrop = (c, cx, cy, r, tipY) => {
  const d = cy - tipY;
  const theta = Math.acos(r / d);
  const right = -Math.PI / 2 + theta;
  const left = -Math.PI / 2 - theta + Math.PI * 2;
  c.moveTo(cx, tipY);
  c.lineTo(cx + r * Math.cos(right), cy + r * Math.sin(right));
  c.arc(cx, cy, r, right, left, false);
  c.closePath();
};

const SHAPES = {
  "veh-train-arrow": (c) => {
    teardrop(c, 24, 31, 14, 0);
  },
  "veh-train-arrow-in": () => {},
  "veh-bus-arrow": (c) => {
    c.roundRect(14, 24, 20, 20, 5);
    c.moveTo(24, 4);
    c.lineTo(34, 26);
    c.lineTo(14, 26);
    c.closePath();
  },
  "veh-bus-arrow-in": () => {},
  "veh-train-dot": (c) => circle(c, 24, 24, 14),
  "veh-train-dot-in": () => {},
  "veh-bus-dot": (c) => c.roundRect(13, 13, 22, 22, 5),
  "veh-bus-dot-in": () => {},
};

export function vehicleIconName(isRail, heading) {
  return `veh-${isRail ? "train" : "bus"}-${heading == null ? "dot" : "arrow"}`;
}

export function registerVehicleIcons(map) {
  for (const [name, draw] of Object.entries(SHAPES)) {
    if (map.hasImage(name)) continue;
    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    draw(ctx);
    ctx.closePath();
    ctx.fill();
    map.addImage(name, ctx.getImageData(0, 0, SIZE, SIZE), { sdf: true, pixelRatio: 2 });
  }
}
