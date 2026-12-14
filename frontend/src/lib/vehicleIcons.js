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
    c.moveTo(24, 20);
    c.lineTo(28, 33);
    c.lineTo(24, 30);
    c.lineTo(20, 33);
  },
  "veh-bus-arrow": (c) => {
    c.moveTo(24, 6);
    c.lineTo(32, 22);
    c.lineTo(16, 22);
    c.closePath();
    circle(c, 24, 31, 10);
  },
  "veh-bus-arrow-in": () => {},
  "veh-train-dot": (c) => c.roundRect(7, 7, 34, 34, 8),
  "veh-train-dot-in": () => {},
  "veh-bus-dot": (c) => circle(c, 24, 24, 12),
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
