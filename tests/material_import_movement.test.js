const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('view_movement.html contains semantic IDs for dynamic import/export mode switching', () => {
    const moveHtml = fs.readFileSync(path.join(__dirname, '..', 'view_movement.html'), 'utf8');

    assert.match(moveHtml, /id="movementHeaderIcon"/);
    assert.match(moveHtml, /id="movementHeaderTitle"/);
    assert.match(moveHtml, /id="movementHeaderBadge"/);
    assert.match(moveHtml, /id="movementHeaderSubtitle"/);
    assert.match(moveHtml, /id="movementCard1Title"/);
    assert.match(moveHtml, /id="movementDateLabel"/);
    assert.match(moveHtml, /id="movementWhLabel"/);
    assert.match(moveHtml, /id="movementReasonLabel"/);
    assert.match(moveHtml, /id="movementCard2Title"/);
    assert.match(moveHtml, /id="movementReceiverLabel"/);
    assert.match(moveHtml, /id="movementNotesLabel"/);
    assert.match(moveHtml, /id="movementSummaryTitle"/);
    assert.match(moveHtml, /id="movementQtyLabel"/);
    assert.match(moveHtml, /id="movementMechanismBadge"/);
    assert.match(moveHtml, /id="movementTableHeading"/);
    assert.match(moveHtml, /id="movementQtyTh"/);
    assert.match(moveHtml, /id="movementEmptyIcon"/);
    assert.match(moveHtml, /id="movementEmptyTitle"/);
    assert.match(moveHtml, /id="movementEmptySubtitle"/);
    assert.match(moveHtml, /id="movementFooterNotice"/);
    assert.match(moveHtml, /id="movementMainWorkspace"[\s\S]*?z-\[100150\]/);
});

test('js_module_movement.html supports openMovementWorkspace with import mode for Nhập Kho Nguyên Liệu', () => {
    const moveJs = fs.readFileSync(path.join(__dirname, '..', 'js_module_movement.html'), 'utf8');

    assert.match(moveJs, /function applyMovementWorkspaceMode\(mode\)/);
    assert.match(moveJs, /headerTitle\.innerText\s*=\s*isImport\s*\?\s*'Nhập Kho Nguyên Liệu'\s*:\s*'Xuất Kho Movement \(CSV\)'/);
    assert.match(moveJs, /window\.openMaterialImportWorkspace\s*=/);
    assert.match(moveJs, /window\.applyMovementWorkspaceMode\s*=\s*applyMovementWorkspaceMode/);
    assert.match(moveJs, /currentMovementMode\s*=\s*\(mode === 'import' \|\| mode === 'material_import'\)\s*\?\s*'import'\s*:\s*'export'/);
    assert.match(moveJs, /NhapKho_NguyenLieu_/);
});

test('Lounge module routes Yêu Cầu Nhập Kho Nguyên Liệu to movement workspace in import mode', () => {
    const jsLounge = fs.readFileSync(path.join(__dirname, '..', 'js_module_lounge.html'), 'utf8');
    const modalLounge = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');

    assert.match(modalLounge, /onclick="openLoungeFoodSafetyInventoryWorkspace\(\)"/);
    assert.match(modalLounge, /Yêu Cầu Nhập Kho Nguyên Liệu/);
    assert.match(jsLounge, /openMovementWorkspace\({\s*mode:\s*'import',\s*source:\s*'lounge'/);
});

