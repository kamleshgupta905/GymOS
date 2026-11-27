/**
 * Pure self-hosted SVG QR generator using bundled `qrcode-terminal/vendor/QRCode`.
 * Zero external network/chart APIs — keeps UPI payload rendering strictly local.
 */
import QRCode from "qrcode-terminal/vendor/QRCode";
import QRErrorCorrectLevel from "qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel";

export function generateSelfHostedQrSvg(data: string): string {
  const qr = new QRCode(-1, QRErrorCorrectLevel.M);
  qr.addData(data);
  qr.make();

  const count = qr.getModuleCount();
  const quietZone = 2;
  const total = count + quietZone * 2;

  const rects: string[] = [];
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) {
        rects.push(`<rect x="${col + quietZone}" y="${row + quietZone}" width="1" height="1" />`);
      }
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" role="img" aria-label="UPI Payment QR Code" shape-rendering="crispEdges">`,
    `<rect width="${total}" height="${total}" fill="#ffffff" />`,
    `<g fill="#0f172a">${rects.join("")}</g>`,
    `</svg>`,
  ].join("");
}
