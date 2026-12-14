const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function read(rel) {
    const raw = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    const scripts = Array.from(raw.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    if (scripts.length > 0) return scripts[0][1];
    return raw;
}

function createDOMContext() {
    const elements = {};
    const listeners = {};

    function makeElement(id) {
        if (!elements[id]) {
            elements[id] = {
                id: id,
                value: '',
                textContent: '',
                innerText: '',
                innerHTML: '',
                style: { display: '' },
                classList: {
                    _classes: new Set(),
                    add(c) { this._classes.add(c); },
                    remove(c) { this._classes.delete(c); },
                    contains(c) { return this._classes.has(c); }
                },
                options: [],
                selectedIndex: 0,
                setAttribute(k, v) { this[k] = v; },
                click() {}
            };
        }
        return elements[id];
    }

    const doc = {
        addEventListener: () => {},
        getElementById: (id) => makeElement(id),
        querySelectorAll: (selector) => {
            return Object.values(elements).filter(e => e.className && e.className.includes(selector.replace('.', '')));
        },
        body: {
            appendChild() {},
            removeChild() {}
        },
        createElement: (tag) => {
            return {
                tagName: tag,
                style: {},
                classList: { add() {}, remove() {} },
                setAttribute() {},
                click() {}
            };
        }
    };

    const storage = {};
    const localStorage = {
        getItem(k) { return storage[k] || null; },
        setItem(k, v) { storage[k] = String(v); },
        removeItem(k) { delete storage[k]; },
        clear() { Object.keys(storage).forEach(k => delete storage[k]); }
    };

    const ctx = {
        document: doc,
        window: null,
        localStorage: localStorage,
        sessionStorage: {
            getItem(k) { return k === 'purchaseSession' ? 'test-token' : null; }
        },
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout: () => {},
        showToast: () => {},
        addEventListener: () => {},
        console: console,
        google: {
            script: {
                run: {
                    withSuccessHandler(sh) {
                        this._success = sh;
                        return this;
                    },
                    withFailureHandler(fh) {
                        this._failure = fh;
                        return this;
                    },
                    getFestiveContracts(token, wh) {
                        if (this._success) this._success({ success: true, contracts: [] });
                    },
                    taxLookupCompanyByMst(token, mst) {
                        if (this._success) {
                            this._success({
                                success: true,
                                found: true,
                                source: 'Cổng Thuế Nhà nước (Google Cloud)',
                                name: 'CÔNG TY TNHH TEST BACKEND',
                                nameEn: 'TEST BACKEND COMPANY LIMITED',
                                address: '123 Phố Huế, Hà Nội',
                                representative: 'Nguyễn Văn Backend'
                            });
                        }
                    }
                }
            }
        },
        navigator: {
            clipboard: {
                writeText: () => Promise.resolve()
            }
        },
        Blob: function(parts) { this.parts = parts; },
        URL: {
            createObjectURL: () => 'blob:mock'
        }
    };
    ctx.window = ctx;
    return { context: ctx, elements: elements, makeElement: makeElement };
}

test('Enterprise Contract Management: Dynamic Industry inference and KPI card calculations', () => {
    const { context, makeElement } = createDOMContext();
    const script = read('js_module_festive_warehouse.html');
    vm.createContext(context);
    vm.runInContext(script, context);

    // 1. Verify industry inference
    const hHamper = { contractNumber: 'HD-HAMPER-2026-001', customer: 'Khách hàng Quà Tết' };
    const hFnb = { contractNumber: 'HD-FNB-2026-002', contractTitle: 'HỢP ĐỒNG RƯỢU VANG & THỰC PHẨM NHẬP KHẨU' };
    const hWholesale = { contractNumber: 'HD-B2B-2026-003', contractTitle: 'HỢP ĐỒNG PHÂN PHỐI ĐẠI LÝ BÁN BUÔN' };
    const hFramework = { contractNumber: 'HD-MSA-2026-004', contractTitle: 'HỢP ĐỒNG NGUYÊN TẮC KHUNG NĂM 2026' };
    const hProc = { contractNumber: 'HD-PROC-2026-005', contractTitle: 'HỢP ĐỒNG CUNG ỨNG NGUYÊN VẬT LIỆU' };

    assert.equal(context.inferContractIndustry(hHamper), 'HAMPER');
    assert.equal(context.inferContractIndustry(hFnb), 'FNB');
    assert.equal(context.inferContractIndustry(hWholesale), 'WHOLESALE');
    assert.equal(context.inferContractIndustry(hFramework), 'FRAMEWORK');
    assert.equal(context.inferContractIndustry(hProc), 'PROCUREMENT');

    // 2. Test dynamic rendering & KPI calculations
    const sampleContracts = [
        {
            contractId: 'C1',
            contractNumber: 'HD-HAMPER-01',
            contractDate: '2026-11-01',
            customer: 'Tập đoàn Alpha',
            taxCode: '0101234567',
            contractAmount: 100000000,
            advancePercent: 50,
            advanceAmount: 50000000,
            status: 'ACTIVE'
        },
        {
            contractId: 'C2',
            contractNumber: 'HD-FNB-02',
            contractDate: '2026-11-02',
            customer: 'Nhà hàng Fine Food',
            taxCode: '0309876543',
            contractAmount: 200000000,
            advancePercent: 40,
            advanceAmount: 80000000,
            status: 'ACTIVE'
        },
        {
            contractId: 'C3',
            contractNumber: 'HD-B2B-03',
            contractDate: '2026-11-03',
            customer: 'Đại lý Beta',
            taxCode: '0105556667',
            contractAmount: 50000000,
            advancePercent: 50,
            advanceAmount: 25000000,
            status: 'DRAFT'
        }
    ];

    context.setFestiveContracts(sampleContracts);
    context.renderFestiveContracts();

    // Check KPI updates
    const totalVal = makeElement('kpiTotalContractValue').textContent;
    assert.ok(totalVal.includes('350.000.000'));

    const countContracts = makeElement('kpiTotalContractsCount').textContent;
    assert.ok(countContracts.includes('3'));

    const badgeHamper = makeElement('badgeIndustryHamper').textContent;
    assert.equal(String(badgeHamper), '1');

    const badgeFnb = makeElement('badgeIndustryFnb').textContent;
    assert.equal(String(badgeFnb), '1');

    const badgeWholesale = makeElement('badgeIndustryWholesale').textContent;
    assert.equal(String(badgeWholesale), '1');

    // 3. Switch Industry Tab to FNB
    context.switchContractIndustryTab('FNB');
    const filteredTbody = makeElement('festiveContractTableBody').innerHTML;
    assert.ok(filteredTbody.includes('HD-FNB-02'));
    assert.ok(!filteredTbody.includes('HD-HAMPER-01'));
});

test('Resilient Multi-Tier Tax Lookup: CRM data, branch 13-to-10 fallback, and backend proxy', async () => {
    const { context, makeElement } = createDOMContext();
    const script = read('js_module_festive_warehouse.html');
    vm.createContext(context);
    vm.runInContext(script, context);

    context.salesCustomersData = [{ taxCode: '0311187079', name: 'Doanh nghiệp ERP', address: '41 Thảo Điền, TP Thủ Đức' }];
    context.localStorage.setItem('annam_tax_cache_v2', JSON.stringify({ '0311187079': { name: 'Stale' } }));

    const partyBInput = makeElement('contractTaxCode');
    partyBInput.value = '0311187079';

    context.lookupTaxForParty('B', true);

    assert.equal(makeElement('contractCustomer').value, 'Doanh nghiệp ERP');
    assert.equal(makeElement('contractAddress').value, '41 Thảo Điền, TP Thủ Đức');

    // 2. Test fallback to Google Apps Script backend proxy when external fetch fails / rate limits (429)
    partyBInput.value = '0111688977';
    // Mock fetch to simulate 429
    context.fetch = function() {
        return Promise.reject(new Error('HTTP 429'));
    };

    context.lookupTaxForParty('B', true);
    await new Promise(r => setTimeout(r, 30));

    // Backend proxy should have been invoked and set party data including English name
    assert.equal(makeElement('contractCustomer').value, 'CÔNG TY TNHH TEST BACKEND');
    assert.equal(makeElement('partyBNameEn').value, 'TEST BACKEND COMPANY LIMITED');
    assert.equal(makeElement('contractAddress').value, '123 Phố Huế, Hà Nội');

    // 3. Direct VietQR lookup populates Party B English name from internationalName
    makeElement('partyBNameEn').value = '';
    partyBInput.value = '0100112140';
    context.fetch = async function () {
        return {
            ok: true,
            async json() {
                return {
                    code: '00',
                    data: {
                        id: '0100112140',
                        name: 'NGÂN HÀNG MIZUHO BANK, LTD.- CHI NHÁNH THÀNH PHỐ HÀ NỘI',
                        internationalName: 'MIZUHO BANK CO.LTD – HANOI BRANCH',
                        address: 'Tầng 12, Tòa nhà CornerStone, 16 Phan Chu Trinh, Hà Nội',
                        representative: 'Katsuhiko Watanabe'
                    }
                };
            }
        };
    };
    context.lookupTaxForParty('B', true);
    await new Promise(r => setTimeout(r, 30));
    assert.equal(makeElement('contractCustomer').value, 'NGÂN HÀNG MIZUHO BANK, LTD.- CHI NHÁNH THÀNH PHỐ HÀ NỘI');
    assert.equal(makeElement('partyBNameEn').value, 'MIZUHO BANK CO.LTD – HANOI BRANCH');
});
