// Vehicle marker shapes, drawn once onto canvases and registered as SDF images so MapLibre can tint them.
// Each marker is two stacked images: the body (tinted with the line/delay colour, outlined for the basemap)
// and a smaller inner glyph (black or white, whichever contrasts with the body colour).
//   train: large circle with a pointer     bus: smaller circle with a pointer
// Vehicles whose direction isn't known yet use the plain circle without the pointer.
const SIZE = 48;

const circle = (c, x, y, r) => {
  c.moveTo(x + r, y);
  c.arc(x, y, r, 0, Math.PI * 2);
};

const SHAPES = {
  "veh-train-arrow": (c) => {
    c.moveTo(24, 0);
    c.lineTo(37, 22);
    c.lineTo(11, 22);
    c.closePath();
    circle(c, 24, 31, 13);
  },
  "veh-train-arrow-in": () => {},
  "veh-bus-arrow": (c) => {
    c.moveTo(24, 3);
    c.lineTo(34, 24);
    c.lineTo(14, 24);
    c.closePath();
    circle(c, 24, 33, 10);
  },
  "veh-bus-arrow-in": () => {},
  "veh-train-dot": (c) => circle(c, 24, 24, 13),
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
