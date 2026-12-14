// Vehicle marker shapes, drawn once onto canvases and registered as SDF images so MapLibre can tint them.
// Each marker is two stacked images: the body (tinted with the line/delay colour, outlined for the basemap)
// and a smaller inner glyph (black or white, whichever contrasts with the body colour).
//   train: arrowhead with an inner chevron      bus: circle with a pointer and a centre dot
// Vehicles whose direction isn't known yet use a plain version: train = rounded square, bus = circle.
const SIZE = 48;

const circle = (c, x, y, r) => {
  c.moveTo(x + r, y);
  c.arc(x, y, r, 0, Math.PI * 2);
};

const SHAPES = {
  "veh-train-arrow": (c) => {
    c.moveTo(24, 2);
    c.lineTo(40, 45);
    c.lineTo(24, 35);
    c.lineTo(8, 45);
  },
  "veh-train-arrow-in": (c) => {
    c.moveTo(24, 17);
    c.lineTo(30, 34);
    c.lineTo(24, 29.5);
    c.lineTo(18, 34);
  },
  "veh-bus-arrow": (c) => {
    c.moveTo(24, 2);
    c.lineTo(34, 20);
    c.lineTo(14, 20);
    c.closePath();
    circle(c, 24, 31, 14);
  },
  "veh-bus-arrow-in": (c) => circle(c, 24, 31, 5.5),
  "veh-train-dot": (c) => c.roundRect(7, 7, 34, 34, 8),
  "veh-train-dot-in": (c) => c.roundRect(17, 17, 14, 14, 3),
  "veh-bus-dot": (c) => circle(c, 24, 24, 16),
  "veh-bus-dot-in": (c) => circle(c, 24, 24, 5.5),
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
