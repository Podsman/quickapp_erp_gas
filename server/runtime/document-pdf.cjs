const PdfPrinter = require('pdfmake');
const bundledFonts = require('pdfmake/build/vfs_fonts');

const printer = new PdfPrinter({
  Roboto: {
    normal: Buffer.from(bundledFonts['Roboto-Regular.ttf'], 'base64'),
    bold: Buffer.from(bundledFonts['Roboto-Medium.ttf'], 'base64'),
    italics: Buffer.from(bundledFonts['Roboto-Italic.ttf'], 'base64'),
    bolditalics: Buffer.from(bundledFonts['Roboto-MediumItalic.ttf'], 'base64')
  }
});

function mapAlignment(alignment, heading) {
  const norm = String(alignment || '').toUpperCase();
  if (norm === 'CENTER') return 'center';
  if (norm === 'RIGHT') return 'right';
  if (norm === 'JUSTIFY') return 'justify';
  if (norm === 'LEFT') return 'left';
  if (heading === 'TITLE' || heading === 'HEADING1') return 'center';
  return 'left';
}

function defaultFontSizeForHeading(heading) {
  if (heading === 'TITLE') return 15;
  if (heading === 'HEADING1') return 13;
  if (heading === 'HEADING2') return 11.5;
  return 10.5;
}

function buildParagraphNode(block, defaultFontSize) {
  const heading = block && block.heading ? block.heading : null;
  const fallbackSize = block && block.fontSize != null ? Number(block.fontSize) : (defaultFontSize || defaultFontSizeForHeading(heading));
  const alignment = mapAlignment(block && block.alignment, heading);
  const indentLeft = Number(block && block.indentStart) || 0;
  const indentFirst = (block && block.indentFirstLine != null) ? Number(block.indentFirstLine) : indentLeft;
  const spacingBefore = block && block.spacingBefore != null ? Number(block.spacingBefore) : (heading ? 6 : 2);
  const spacingAfter = block && block.spacingAfter != null ? Number(block.spacingAfter) : 3;
  const lineHeight = Number(block && block.lineSpacing) || 1.15;

  const baseBold = block && block.bold !== undefined ? Boolean(block.bold) : Boolean(heading && heading !== 'NORMAL');
  const baseItalics = Boolean(block && block.italic);
  const baseUnderline = Boolean(block && block.underline);

  let textPayload;
  if (Array.isArray(block && block.runs) && block.runs.length > 0) {
    textPayload = block.runs.map(run => {
      const part = {
        text: String(run.text || ''),
        bold: run.bold !== undefined ? Boolean(run.bold) : baseBold,
        italics: run.italic !== undefined ? Boolean(run.italic) : baseItalics,
        fontSize: run.fontSize != null ? Number(run.fontSize) : fallbackSize
      };
      if (run.underline !== undefined ? run.underline : baseUnderline) {
        part.decoration = 'underline';
      }
      return part;
    });
  } else {
    textPayload = String((block && block.text) || '');
  }

  if (indentLeft > 0 && indentFirst < indentLeft) {
    const markerWidth = Math.max(12, indentLeft - indentFirst);
    if (!Array.isArray(textPayload) && textPayload.indexOf('\t') !== -1) {
      const tabIdx = textPayload.indexOf('\t');
      return {
        columns: [
          {
            width: markerWidth,
            text: textPayload.slice(0, tabIdx),
            fontSize: fallbackSize,
            bold: baseBold,
            italics: baseItalics
          },
          {
            width: '*',
            text: textPayload.slice(tabIdx + 1),
            fontSize: fallbackSize,
            bold: baseBold,
            italics: baseItalics,
            alignment,
            lineHeight
          }
        ],
        columnGap: 0,
        margin: [indentFirst, spacingBefore, 0, spacingAfter]
      };
    }
    if (Array.isArray(textPayload)) {
      const markerRuns = [];
      const bodyRuns = [];
      let splitDone = false;
      for (let i = 0; i < textPayload.length; i++) {
        const part = textPayload[i];
        if (!splitDone && part.text.indexOf('\t') !== -1) {
          const tabIdx = part.text.indexOf('\t');
          const beforeText = part.text.slice(0, tabIdx);
          const afterText = part.text.slice(tabIdx + 1);
          if (beforeText) markerRuns.push(Object.assign({}, part, { text: beforeText }));
          if (afterText) bodyRuns.push(Object.assign({}, part, { text: afterText }));
          splitDone = true;
        } else if (!splitDone) {
          markerRuns.push(part);
        } else {
          bodyRuns.push(part);
        }
      }
      if (splitDone) {
        return {
          columns: [
            { width: markerWidth, text: markerRuns.length ? markerRuns : '' },
            { width: '*', text: bodyRuns.length ? bodyRuns : '', alignment, lineHeight }
          ],
          columnGap: 0,
          margin: [indentFirst, spacingBefore, 0, spacingAfter]
        };
      }
    }
  }

  const node = {
    text: textPayload,
    fontSize: fallbackSize,
    bold: baseBold,
    italics: baseItalics,
    alignment,
    lineHeight,
    margin: [indentLeft, spacingBefore, 0, spacingAfter]
  };
  if (indentFirst > indentLeft) {
    node.leadingIndent = indentFirst - indentLeft;
  }
  if (baseUnderline && !Array.isArray(textPayload)) {
    node.decoration = 'underline';
  }
  return node;
}

function scaleWidthsToA4(columnWidths, colCount) {
  if (!Array.isArray(columnWidths) || !columnWidths.length) {
    return Array.from({ length: colCount }, () => '*');
  }
  const usableWidth = 495;
  const raw = [];
  let sum = 0;
  for (let i = 0; i < colCount; i++) {
    const w = Number(columnWidths[i]);
    const val = isFinite(w) && w > 0 ? w : (usableWidth / Math.max(1, colCount));
    raw.push(val);
    sum += val;
  }
  if (sum <= 0) return Array.from({ length: colCount }, () => '*');
  const factor = usableWidth / sum;
  return raw.map(w => Math.round(w * factor * 10) / 10);
}

function buildTableNode(block) {
  const richRows = Array.isArray(block.richRows) && block.richRows.length ? block.richRows : null;
  const plainRows = Array.isArray(block.rows) ? block.rows : [];
  const rowCount = richRows ? richRows.length : plainRows.length;
  if (!rowCount) return { text: '' };
  const colCount = richRows ? (richRows[0] ? richRows[0].length : 0) : (plainRows[0] ? plainRows[0].length : 0);
  if (!colCount) return { text: '' };

  const body = [];
  for (let r = 0; r < rowCount; r++) {
    const rowCells = [];
    for (let c = 0; c < colCount; c++) {
      if (richRows) {
        const cell = (richRows[r] && richRows[r][c]) || { paragraphs: [], image: null };
        const stack = [];
        if (cell.image && cell.image.data) {
          stack.push({
            image: cell.image.data,
            fit: [Math.max(1, Number(cell.image.width || 48) * 0.75), Math.max(1, Number(cell.image.height || 48) * 0.75)],
            margin: [0, 0, 0, 2]
          });
        }
        const paras = Array.isArray(cell.paragraphs) ? cell.paragraphs : [];
        paras.forEach(p => {
          stack.push(buildParagraphNode(p, 10));
        });
        if (!stack.length) stack.push({ text: '' });
        rowCells.push(stack.length === 1 ? stack[0] : { stack });
      } else {
        rowCells.push({ text: String((plainRows[r] && plainRows[r][c]) || ''), fontSize: 10 });
      }
    }
    body.push(rowCells);
  }

  const borderWidth = block.borderWidth !== undefined ? Number(block.borderWidth) : 1;
  const borderColor = String(block.borderColor || '#000000');
  const boxOnly = Boolean(block.boxOnly);
  const pad = block.cellPadding || { top: 3, bottom: 3, left: 4, right: 4 };

  let layout;
  if (borderWidth <= 0) {
    layout = {
      hLineWidth: () => 0,
      vLineWidth: () => 0,
      paddingTop: () => Number(pad.top) || 2,
      paddingBottom: () => Number(pad.bottom) || 2,
      paddingLeft: () => Number(pad.left) || 2,
      paddingRight: () => Number(pad.right) || 2
    };
  } else if (boxOnly) {
    layout = {
      hLineWidth: (i, node) => (i === 0 || i === node.table.body.length) ? borderWidth : 0,
      vLineWidth: (i, node) => (i === 0 || i === node.table.widths.length) ? borderWidth : 0,
      hLineColor: () => borderColor,
      vLineColor: () => borderColor,
      paddingTop: () => 6,
      paddingBottom: () => 6,
      paddingLeft: () => 8,
      paddingRight: () => 8
    };
  } else {
    layout = {
      hLineWidth: () => borderWidth,
      vLineWidth: () => borderWidth,
      hLineColor: () => borderColor,
      vLineColor: () => borderColor,
      paddingTop: () => Number(pad.top) || 4,
      paddingBottom: () => Number(pad.bottom) || 4,
      paddingLeft: () => Number(pad.left) || 5,
      paddingRight: () => Number(pad.right) || 5
    };
  }

  return {
    table: {
      widths: scaleWidthsToA4(block.columnWidths, colCount),
      body
    },
    layout,
    margin: [0, 3, 0, 6]
  };
}

function buildFooterFn(footer) {
  if (!footer || !Array.isArray(footer.blocks) || !footer.blocks.length) return undefined;
  const firstPara = footer.blocks.find(b => b && b.type === 'paragraph');
  if (!firstPara) return undefined;
  const template = String(firstPara.text || 'Page {page} of {pages}');
  const alignment = mapAlignment(firstPara.alignment || 'CENTER');
  const fontSize = Number(firstPara.fontSize) || 9.5;
  return function (currentPage, pageCount) {
    const parts = [];
    const tokens = template.split(/(\{page\}|\{pages\})/g);
    tokens.forEach(tok => {
      if (tok === '{page}') {
        parts.push({ text: String(currentPage), bold: true });
      } else if (tok === '{pages}') {
        parts.push({ text: String(pageCount), bold: false });
      } else if (tok) {
        parts.push({ text: tok });
      }
    });
    return {
      text: parts,
      alignment,
      fontSize,
      margin: [50, 8, 50, 0]
    };
  };
}

async function renderPdf(blocks, footer) {
  const content = (Array.isArray(blocks) ? blocks : []).map(block => {
    if (block.type === 'image') {
      return {
        image: block.data,
        fit: [Math.max(1, Number(block.width || 60) * 0.75), Math.max(1, Number(block.height || 60) * 0.75)],
        margin: [0, 0, 0, 8]
      };
    }
    if (block.type === 'table') {
      return buildTableNode(block);
    }
    return buildParagraphNode(block);
  });
  const docDef = {
    pageSize: 'A4',
    pageMargins: [50, 42, 50, 46],
    content
  };
  const footerFn = buildFooterFn(footer);
  if (footerFn) docDef.footer = footerFn;

  const pdf = printer.createPdfKitDocument(docDef);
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
