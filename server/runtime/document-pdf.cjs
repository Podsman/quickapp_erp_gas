const PdfPrinter = require('pdfmake');
const bundledFonts = require('pdfmake/build/vfs_fonts');
const printer = new PdfPrinter({
  Roboto: {
    normal: Buffer.from(bundledFonts['Roboto-Regular.ttf'], 'base64'),
    bold: Buffer.from(bundledFonts['Roboto-Medium.ttf'], 'base64')
  }
});

async function renderPdf(blocks) {
  const content = blocks.map(block => {
    if (block.type === 'image') return { image: block.data, fit: [block.width * 0.75, block.height * 0.75], margin: [0, 0, 0, 8] };
    if (block.type === 'table') {
      return { table: { widths: block.rows[0].map(() => '*'), body: block.rows }, layout: 'lightHorizontalLines', margin: [0, 4, 0, 8] };
    }
    const title = block.heading === 'TITLE';
    return { text: block.text, bold: Boolean(block.heading), fontSize: title ? 16 : block.heading ? 12 : 10.5,
      alignment: title || block.heading === 'HEADING1' ? 'center' : 'left', margin: [0, block.heading ? 6 : 2, 0, 3] };
  });
  const pdf = printer.createPdfKitDocument({ pageSize: 'A4', pageMargins: [50, 42, 50, 42], content });
  const chunks = [];
  const complete = new Promise((resolve, reject) => {
    pdf.on('data', chunk => chunks.push(chunk));
    pdf.on('error', reject);
    pdf.on('end', () => resolve(Buffer.concat(chunks).toString('base64')));
  });
  pdf.end();
  return complete;
}

module.exports = { renderPdf };
