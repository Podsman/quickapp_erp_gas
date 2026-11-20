const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class MockSheet {
    constructor() {
        this.rows = [];
    }

    getLastRow() { return this.rows.length; }
    getLastColumn() { return Math.max(0, ...this.rows.map(row => row.length)); }
    getRange(row, column, rowCount, columnCount) {
        return {
            getValues: () => Array.from({ length: rowCount }, (_, rowOffset) =>
                Array.from({ length: columnCount }, (_, columnOffset) =>
                    this.rows[row + rowOffset - 1]?.[column + columnOffset - 1] ?? ''
                )
            ),
            setValues: values => values.forEach((valueRow, rowOffset) => {
                const targetRow = row + rowOffset - 1;
                if (!this.rows[targetRow]) this.rows[targetRow] = [];
                valueRow.forEach((value, columnOffset) => {
                    this.rows[targetRow][column + columnOffset - 1] = value;
                });
            })
        };
    }
    appendRow(row) { this.rows.push(row.slice()); }
}

function createHarness() {
    const sheet = new MockSheet();
    const actors = {
        alice: { username: 'alice', store: 'RGSTBP', allowedStores: ['RGSTBP'], isGlobal: false },
        bob: { username: 'bob', store: 'RGSTBP', allowedStores: ['RGSTBP'], isGlobal: false },
        admin: { username: 'admin', store: 'ALL', allowedStores: ['ALL'], isGlobal: true }
    };
    const context = {
        Logger: { log() {} },
        LockService: {
            getScriptLock() {
                return { waitLock() {}, releaseLock() {} };
            }
        },
        getPurchaseSpreadsheet_() {
            return {
                getSheetByName(name) { return name === 'LoungePOSTables' ? sheet : null; },
                insertSheet(name) {
                    assert.equal(name, 'LoungePOSTables');
                    return sheet;
                }
            };
        },
        purchaseRequireActor_(token) {
            if (!actors[token]) throw new Error('UNAUTHENTICATED: Invalid session.');
            return actors[token];
        },
        purchaseBranchAllowed_(actor, store) {
            return actor.isGlobal || actor.allowedStores.includes(store);
        }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'lounge_pos_backend.gs'), 'utf8'), context);
    return { backend: context, sheet };
}

function serialize(value) {
    return JSON.parse(JSON.stringify(value));
}

const sampleOrder = [{
    item: {
        id: 'SKU-1',
        code: 'SKU-1',
        nameVn: 'Cà phê sữa',
        price: 50000,
        category: '50101 - Coffee',
        unit: 'Ly'
    },
    qty: 2,
    note: 'Ít đá'
}];

test('Lounge table states are initialized per authorized store and claims are exclusive', () => {
    const { backend, sheet } = createHarness();
    const initial = backend.getLoungePosTableStates('alice', 'RGSTBP');
    assert.equal(initial.success, true);
    assert.equal(initial.tables.length, 18);
    assert.equal(initial.tables[0].status, 'available');
    assert.equal(sheet.rows[0][0], 'Store');

    const claim = backend.claimLoungePosTable('alice', { store: 'RGSTBP', tableCode: 'B-01' });
    assert.equal(claim.success, true);
    assert.equal(claim.record.ownerUsername, 'alice');
    assert.equal(claim.record.status, 'occupied');
    assert.equal(claim.record.revision, 1);

    const sameOwner = backend.claimLoungePosTable('alice', { store: 'RGSTBP', tableCode: 'B-01' });
    assert.equal(sameOwner.success, true);
    assert.equal(sameOwner.record.revision, 1);

    const competingClaim = backend.claimLoungePosTable('bob', { store: 'RGSTBP', tableCode: 'B-01' });
    assert.equal(competingClaim.success, false);
    assert.equal(competingClaim.code, 'TABLE_TAKEN');
    assert.equal(competingClaim.record.ownerUsername, 'alice');
});

test('Lounge table order mutations require the owner and current revision', () => {
    const { backend } = createHarness();
    backend.claimLoungePosTable('alice', { store: 'RGSTBP', tableCode: 'B-02' });

    const saved = backend.saveLoungePosTableOrder('alice', {
        store: 'RGSTBP', tableCode: 'B-02', revision: 1, order: sampleOrder
    });
    assert.equal(saved.success, true);
    assert.equal(saved.record.order[0].qty, 2);
    assert.equal(saved.record.revision, 2);

    const stale = backend.saveLoungePosTableOrder('alice', {
        store: 'RGSTBP', tableCode: 'B-02', revision: 1, order: []
    });
    assert.equal(stale.success, false);
    assert.equal(stale.code, 'CONFLICT');

    const otherOwner = backend.saveLoungePosTableOrder('bob', {
        store: 'RGSTBP', tableCode: 'B-02', revision: 2, order: []
    });
    assert.equal(otherOwner.success, false);
    assert.equal(otherOwner.code, 'FORBIDDEN');
});

test('draft printing and release update the shared table lifecycle', () => {
    const { backend } = createHarness();
    backend.claimLoungePosTable('alice', { store: 'RGSTBP', tableCode: 'L-01' });
    const saved = backend.saveLoungePosTableOrder('alice', {
        store: 'RGSTBP', tableCode: 'L-01', revision: 1, order: sampleOrder
    });
    const draft = backend.markLoungePosTableDraftPrinted('alice', {
        store: 'RGSTBP', tableCode: 'L-01', revision: saved.record.revision
    });
    assert.equal(draft.success, true);
    assert.equal(draft.record.status, 'draft_printed');
    assert.ok(draft.record.draftPrintedAt);
    assert.equal(draft.record.order[0].qty, 2);

    const resumed = backend.saveLoungePosTableOrder('alice', {
        store: 'RGSTBP', tableCode: 'L-01', revision: draft.record.revision, order: sampleOrder
    });
    assert.equal(resumed.record.status, 'occupied');
    assert.equal(resumed.record.draftPrintedAt, '');

    const released = backend.releaseLoungePosTable('alice', {
        store: 'RGSTBP', tableCode: 'L-01', revision: resumed.record.revision
    });
    assert.equal(released.success, true);
    assert.equal(released.record.status, 'available');
    assert.equal(released.record.ownerUsername, '');
    assert.deepEqual(serialize(released.record.order), []);
});

test('Lounge POS rejects unauthorized stores, invalid tables, and malformed orders', () => {
    const { backend } = createHarness();
    const wrongStore = backend.getLoungePosTableStates('alice', 'RGSHN');
    assert.equal(wrongStore.success, false);
    assert.equal(wrongStore.code, 'FORBIDDEN');

    const invalidTable = backend.claimLoungePosTable('alice', {
        store: 'RGSTBP', tableCode: 'FAKE-1'
    });
    assert.equal(invalidTable.success, false);
    assert.equal(invalidTable.code, 'INVALID_TABLE');

    const claim = backend.claimLoungePosTable('alice', { store: 'RGSTBP', tableCode: 'B-03' });
    const invalidOrder = backend.saveLoungePosTableOrder('alice', {
        store: 'RGSTBP',
        tableCode: 'B-03',
        revision: claim.record.revision,
        order: [{ item: { id: 'SKU-1', nameVn: 'Test', price: 1 }, qty: 0 }]
    });
    assert.equal(invalidOrder.success, false);
    assert.equal(invalidOrder.code, 'INVALID_ORDER');
});

test('Lounge table states remain isolated by store', () => {
    const { backend } = createHarness();
    backend.claimLoungePosTable('alice', { store: 'RGSTBP', tableCode: 'B-04' });

    const otherStore = backend.getLoungePosTableStates('admin', 'RGSHN');
    const table = otherStore.tables.find(entry => entry.tableCode === 'B-04');
    assert.equal(table.status, 'available');

    const sameStore = backend.getLoungePosTableStates('alice', 'RGSTBP');
    assert.equal(sameStore.tables.find(entry => entry.tableCode === 'B-04').ownerUsername, 'alice');
});
