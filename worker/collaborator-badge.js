import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const INK = rgb(0.055, 0.145, 0.235);
const CORAL = rgb(0.95, 0.44, 0.36);
const WHITE = rgb(1, 1, 1);
const MUTED = rgb(0.31, 0.39, 0.46);
const PALE = rgb(0.95, 0.97, 0.98);
const BADGE_WIDTH = 85.6 * 72 / 25.4;
const BADGE_HEIGHT = 53.98 * 72 / 25.4;
const COPY = {
  es: { title: "CREDENCIAL DE COLABORACIÓN", sales: "Comercial", distributor: "Distribución", issue: "Emisión", footer: "Credencial interna · No es un documento de identidad" },
  it: { title: "TESSERINO COLLABORATORE", sales: "Sales", distributor: "Distributore", issue: "Emissione", footer: "Tesserino aziendale · Non è un documento di identità" },
  en: { title: "COLLABORATOR BADGE", sales: "Sales", distributor: "Distributor", issue: "Issued", footer: "Company badge · Not an identity document" },
};

/** @param {string} value */
export function isBadgeName(value) {
  // The standard PDF fonts use WinAnsi. Preserve accents in the supported set;
  // the user can enter the Latin spelling shown on their document if needed.
  return value.length >= 2 && value.length <= 100
    && /\p{L}/u.test(value)
    && /^[A-Za-zÀ-ÖØ-öø-ÿŠšŽžŒœŸ .’'\-]+$/u.test(value);
}

/** @param {{name: string, role: 'sales'|'distributor', island: string|null, code: string, issuedAt: string, locale: 'es'|'it'|'en', portrait: ArrayBuffer}} badge */
export async function buildCollaboratorBadge(badge) {
  const pdf = await PDFDocument.create();
  const [regular, bold, portrait] = await Promise.all([
    pdf.embedFont(StandardFonts.Helvetica),
    pdf.embedFont(StandardFonts.HelveticaBold),
    pdf.embedJpg(badge.portrait),
  ]);
  const labels = COPY[badge.locale] ?? COPY.es;
  const page = pdf.addPage([BADGE_WIDTH, BADGE_HEIGHT]);
  const right = BADGE_WIDTH - 12;
  const detailX = 88;
  const detailWidth = right - detailX;
  const date = new Intl.DateTimeFormat(badge.locale === "en" ? "en-GB" : badge.locale, { dateStyle: "short", timeZone: "Atlantic/Canary" }).format(new Date(badge.issuedAt));

  pdf.setTitle(`${labels.title} · Vivi Le Canarie`);
  pdf.setAuthor("Vivi Le Canarie");
  page.drawRectangle({ x: 0, y: 0, width: BADGE_WIDTH, height: BADGE_HEIGHT, color: WHITE });
  page.drawRectangle({ x: 0, y: 112, width: BADGE_WIDTH, height: BADGE_HEIGHT - 112, color: INK });
  page.drawRectangle({ x: 12, y: 124, width: 18, height: 18, color: CORAL });
  page.drawText("V", { x: 17.4, y: 129, size: 10, font: bold, color: INK });
  page.drawText("VIVI LE CANARIE", { x: 36, y: 133.6, size: 10, font: bold, color: WHITE });
  page.drawText(labels.title, { x: 36, y: 122.6, size: 6.5, font: bold, color: CORAL });

  const frame = { x: 12, y: 28, width: 64, height: 73 };
  page.drawRectangle({ ...frame, color: PALE });
  const image = portrait.scale(Math.min(frame.width / portrait.width, frame.height / portrait.height));
  page.drawImage(portrait, { ...image, x: frame.x + (frame.width - image.width) / 2, y: frame.y + (frame.height - image.height) / 2 });

  let nameSize = 14;
  let nameLines = wrapName(badge.name, bold, nameSize, detailWidth);
  while (nameLines.length > (nameSize > 10 ? 2 : 3) && nameSize > 3) {
    nameSize -= 0.5;
    nameLines = wrapName(badge.name, bold, nameSize, detailWidth);
  }
  nameLines.forEach((line, index) => page.drawText(line, { x: detailX, y: 97 - index * (nameSize + 1.5), size: nameSize, font: bold, color: INK }));
  page.drawText(labels[badge.role], { x: detailX, y: 64.5, size: 9.5, font: bold, color: INK });
  if (badge.island) page.drawText(badge.island, { x: detailX, y: 52.5, size: 8, font: regular, color: MUTED });
  page.drawText(badge.code, { x: detailX, y: 39, size: 7.5, font: bold, color: INK });
  page.drawText(`${labels.issue}: ${date}`, { x: detailX, y: 28.5, size: 6.7, font: regular, color: MUTED });
  page.drawRectangle({ x: 0, y: 0, width: BADGE_WIDTH, height: 19, color: PALE });
  page.drawText(labels.footer, { x: 12, y: 7, size: 6.55, font: regular, color: MUTED });

  return pdf.save();
}

/** @param {string} text @param {import('pdf-lib').PDFFont} font @param {number} size @param {number} width */
function wrapName(text, font, size, width) {
  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    const joined = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(joined, size) <= width) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const character of word) {
      if (font.widthOfTextAtSize(`${line}${character}`, size) > width) {
        lines.push(line);
        line = "";
      }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}
