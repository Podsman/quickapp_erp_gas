const assert = require('node:assert/strict');
const test = require('node:test');
const zlib = require('node:zlib');
const { GasHostPool, isAllowedExternalUrl } = require('./gas-host.cjs');
const { MemoryStorageDriver } = require('../storage/memory-driver.cjs');

test('Currency providers are allowlisted only over HTTPS', () => {
  assert.equal(isAllowedExternalUrl('https://api.frankfurter.dev/v2/currencies'), true);
  assert.equal(isAllowedExternalUrl('https://portal.vietcombank.com.vn/Usercontrols/TVPortal.TyGia/pXML.aspx'), true);
  assert.equal(isAllowedExternalUrl('http://api.frankfurter.dev/v2/currencies'), false);
});

test('GasHostPool loads all 17 GS files and executes core GAS adapters cleanly', async () => {
  const storage = new MemoryStorageDriver();
  await storage.init();
  const host = new GasHostPool({ storage, poolSize: 1 });
  await host.start();

  try {
    assert.ok(host.isPublicMethod('loginUser'));
    assert.ok(host.isPublicMethod('setupErpMasterSheets'));
    assert.ok(host.isPublicMethod('systemCreateBackup'));
    assert.ok(host.isPublicMethod('exportFestiveContract'));
    assert.equal(host.isPublicMethod('doGet'), false);
    assert.equal(host.isPublicMethod('doPost'), false);

    // Verify lazy HTML dictionary RPC runs cleanly inside VM too
    const viJson = await host.invoke('getI18nDictionary', ['vi'], { clientId: 'test-client' });
    const parsedVi = JSON.parse(viJson);
    assert.ok(parsedVi && typeof parsedVi === 'object');

    // Verify tenant mode status returns true in Cloud runtime
    const tenantMode = await host.invoke('getQuickappTenantModeStatus', [], { clientId: 'test-client' });
    assert.equal(tenantMode, true);

    // Verify Date values round-trip through storage JSONB as real Date objects
    const now = new Date('2026-11-23T03:00:00.000Z');
    await storage.saveSheetsBatch('__GLOBAL__', [{
      op: 'upsert',
      sheetName: 'DateTest',
      order: 0,
      rows: [['ColA', 'ColB'], ['Row1', now]]
    }]);
    const sheet = await storage.getSheet('__GLOBAL__', 'DateTest');
    assert.ok(sheet.rows[1][1] instanceof Date);
    assert.equal(sheet.rows[1][1].toISOString(), now.toISOString());

    // Verify encrypted secret properties round-trip and stay encrypted at rest
    await storage.setProperty('tenant-a', 'SYSCFG_SECRET_vatPassword', 'SuperSecret123');
    const rawProp = storage.properties.get('tenant-a\u0000SYSCFG_SECRET_vatPassword');
    assert.equal(rawProp.isEncrypted, true);
    assert.notEqual(rawProp.value, 'SuperSecret123');
    assert.equal(await storage.getProperty('tenant-a', 'SYSCFG_SECRET_vatPassword'), 'SuperSecret123');
    assert.equal(await storage.getProperty('tenant-b', 'SYSCFG_SECRET_vatPassword'), null);

    // Verify backup snapshot produces valid gzipped JSON
    const bkp = await storage.createBackupSnapshot({
      tenantId: '__GLOBAL__',
      backupId: 'BKP-TEST-1',
      backupName: 'Test-Snapshot',
      createdBy: 'tester'
    });
    assert.equal(bkp.sheetsCount, 1);
    assert.equal(bkp.totalRows, 2);
    const storedBkp = await storage.getBackup('BKP-TEST-1');
    const decoded = JSON.parse(zlib.gunzipSync(storedBkp.snapshotGz).toString('utf8'));
    assert.equal(decoded.sheets[0].name, 'DateTest');
  } finally {
    await host.shutdown();
    await storage.close();
  }
});

test('Distributed locks serialize concurrent lock acquisitions in MemoryStorageDriver', async () => {
  const storage = new MemoryStorageDriver();
  const order = [];
  const lock1 = await storage.acquireLock('tenant:t1', 2000);
  order.push('acquired-1');

  const waiter = storage.acquireLock('tenant:t1', 2000).then(async lock2 => {
    order.push('acquired-2');
    await storage.releaseLock(lock2);
    order.push('released-2');
  });

  await new Promise(r => setTimeout(r, 40));
  order.push('releasing-1');
  await storage.releaseLock(lock1);
  await waiter;

  assert.deepEqual(order, ['acquired-1', 'releasing-1', 'acquired-2', 'released-2']);
  await storage.close();
});

function readZipEntries(zipBuffer) {
  assert.equal(zipBuffer.slice(0, 4).toString('hex'), '504b0304', 'DOCX must start with PK\\x03\\x04');
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= zipBuffer.length && zipBuffer.readUInt32LE(offset) === 0x04034b50) {
    const compSize = zipBuffer.readUInt32LE(offset + 18);
    const nameLen = zipBuffer.readUInt16LE(offset + 26);
    const extraLen = zipBuffer.readUInt16LE(offset + 28);
    const name = zipBuffer.slice(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    entries.set(name, zipBuffer.slice(dataStart, dataStart + compSize));
    offset = dataStart + compSize;
  }
  return entries;
}

test('GasHostPool exports valid PDF and DOCX commercial documents for contract, payment request, appendix, and liquidation', async () => {
  const storage = new MemoryStorageDriver();
  await storage.init();
  const host = new GasHostPool({ storage, poolSize: 1 });
  await host.start();

  try {
    assert.ok(host.isPublicMethod('updateFestiveContract'));
    assert.ok(host.isPublicMethod('deleteFestiveContract'));
    assert.ok(host.isPublicMethod('updateFestiveContractAppendix'));
    assert.ok(host.isPublicMethod('deleteFestiveContractAppendix'));
    assert.ok(host.isPublicMethod('exportFestiveLiquidation'));

    await storage.saveSheetsBatch('__GLOBAL__', [
      {
        op: 'upsert',
        sheetName: 'Tenants',
        order: 0,
        rows: [['TenantId', 'TenantEmail', 'GoogleSubject', 'SpreadsheetId', 'State', 'SchemaVersion', 'CreatedAt', 'UpdatedAt', 'LastError']]
      },
      {
        op: 'upsert',
        sheetName: 'App_Activations',
        order: 1,
        rows: [['WebID', 'Username', 'License Key', 'Activated At', 'Expires At', 'Last Validated At', 'Status', 'Validator Message', 'Cumulative Expires At', 'Granted Days', 'Store', 'Hidden Login Accounts']]
      }
    ]);

    const tenantId = 'tenant-e2e-docs';
    const webId = 'WEB-2222333344445555';
    const boot = await host.bootstrapTenant({
      tenantId,
      webId,
      ownerEmail: 'owner@annam-test.vn',
      company: {
        companyName: 'CÔNG TY TNHH PHÂN PHỐI SÀNH ĐIỆU',
        englishName: 'GOURMET DISTRIBUTION CO., LTD',
        taxCode: '0311187079',
        address: '41 Thảo Điền, P. An Khánh, TP.HCM',
        legalRep: 'SEBASTIEN LESTANG',
        repTitle: 'Tổng Điều Hành',
        bankAccount: '0071000912731',
        bankName: 'Ngân hàng TMCP Ngoại Thương Việt Nam (VIETCOMBANK)'
      },
      branch: {
        storeName: 'Store Hanoi Centre',
        deptCode: 'HAN01',
        warehouseCode: 'WH-HAN01',
        siteCode: 'HANATBP',
        festiveWarehouse: 'HAN_FESTIVE'
      },
      admin: {
        username: 'contract_admin',
        password: 'Password2026',
        fullName: 'Admin Hop Dong'
      }
    }, { clientId: 'test-e2e' });
    assert.ok(boot && boot.tenantId, 'Tenant bootstrap should return tenantId');

    const loginRes = await host.invoke('loginUser', ['contract_admin', 'Password2026', webId, boot.email], { clientId: 'test-e2e' });
    assert.equal(loginRes.success, true, loginRes.message);
    const token = loginRes.purchaseSession;
    const ctx = { clientId: 'test-e2e', sessionToken: token, tenantId };

    const saved = await host.invoke('saveFestiveContract', [token, {
      contractNumber: '216/AGM-DONG-A/2026',
      contractDate: '2026-12-01',
      festiveWarehouse: 'HAN_FESTIVE',
      customer: 'CÔNG TY TNHH TRUYỀN THÔNG GEMFLOW MEDIA',
      taxCode: '0111556321',
      address: 'Tầng 3 số 141 Hoàng Hoa Thám, Hà Nội',
      contractAmount: 104671000,
      advancePercent: 50,
      penaltyPercent: 8,
      termDays: 7,
      partyA: {
        name: 'CÔNG TY TNHH PHÂN PHỐI SÀNH ĐIỆU',
        nameEn: 'GOURMET DISTRIBUTION CO., LTD',
        taxCode: '0311187079',
        address: '41 Thảo Điền, P. An Khánh, TP.HCM',
        email: 'secret-partya@example.com',
        phone: '0909123456',
        representative: 'SEBASTIEN LESTANG',
        position: 'Tổng Điều Hành',
        authorization: 'số 1811/AGM-UQ ngày 18/11/2026',
        bankAccountHolder: 'CONG TY TNHH PHAN PHOI SANH DIEU',
        bankName: 'Ngân hàng TMCP Ngoại Thương Việt Nam (VIETCOMBANK)',
        bankAccountNumber: '0071000912731'
      },
      partyB: {
        name: 'CÔNG TY TNHH TRUYỀN THÔNG GEMFLOW MEDIA',
        taxCode: '0111556321',
        representative: 'Vũ Đức Hải',
        position: 'Giám đốc',
        address: 'Tầng 3 số 141 Hoàng Hoa Thám, Hà Nội'
      },
      templateVersion: 'hamper-2026',
      deliveryItemsText: 'H01 | Giỏ quà | Giỏ | 10 | 500000',
      terms: [
        {
          titleVi: 'ĐIỀU 3: PHƯƠNG THỨC GIAO HÀNG',
          titleEn: 'ARTICLE 3: TERMS OF DELIVERY',
          textVi: 'Bên A giao hàng miễn phí nội thành.\nGiao trong 5 đến 7 ngày.',
          textEn: 'Party A provides free inner-city delivery.\nDelivery within 5 to 7 days.'
        },
        {
          titleVi: 'ĐIỀU 5: ĐIỀU KIỆN BẤT KHẢ KHÁNG',
          titleEn: 'ARTICLE 5: FORCE MAJEURE',
          textVi: '5.1 Sự kiện bất khả kháng là sự kiện khách quan (“Bất Khả Kháng”).',
          textEn: 'Force majeure event is an objective event (“Force Majeure”).'
        }
      ]
    }], ctx);
    assert.equal(saved.success, true, saved.message);
    const contractId = saved.contract.contractId;
    assert.equal(saved.contract.deliveryItems[0].qty, 10);

    const tinyPngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    // 1. Contract PDF & DOCX
    const conPdf = await host.invoke('exportFestiveContract', [token, contractId, 'PDF', tinyPngDataUrl], ctx);
    assert.equal(conPdf.success, true, conPdf.message);
    const conPdfFile = await storage.getFile(conPdf.fileId);
    assert.equal(conPdfFile.content.slice(0, 5).toString('utf8'), '%PDF-');

    const conDocx = await host.invoke('exportFestiveContract', [token, contractId, 'DOCX', tinyPngDataUrl], ctx);
    assert.equal(conDocx.success, true, conDocx.message);
    const conDocxFile = await storage.getFile(conDocx.fileId);
    const conZip = readZipEntries(conDocxFile.content);
    const conXml = conZip.get('word/document.xml').toString('utf8');
    assert.ok(!conZip.has('word/media/image1.png'), 'Contract DOCX must NOT embed brand logo');
    assert.ok(!conXml.includes('secret-partya@example.com'), 'Contract DOCX must omit Party A email');
    assert.ok(conXml.includes('Times New Roman'));
    assert.ok(conXml.includes('<w:jc w:val="center"/>'));
    assert.ok(conXml.includes('<w:i/>'));
    assert.ok(conXml.includes('<w:vAlign w:val="top"/>'), 'Table cells must be top-aligned');
    assert.ok(conXml.includes('<w:tblLayout w:type="fixed"/>'), 'Tables must use fixed layout');
    assert.ok(conXml.includes('w:hanging="720"') && conXml.includes('<w:tab/>'), 'Clause paragraphs must use hanging indentation with tab stop');
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<\/w:rPr>).)*?<w:b\/>(?:(?!<\/w:rPr>).)*?<w:i\/>(?:(?!<\/w:rPr>).)*?<\/w:rPr><w:t[^>]*>SALE AND PURCHASE AGREEMENT<\/w:t>/,
      'English contract title must be bold italic matching reference layout'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<\/w:rPr>).)*?<w:b\/>(?:(?!<\/w:rPr>).)*?<w:i\/>(?:(?!<\/w:rPr>).)*?<\/w:rPr><w:t[^>]*>ARTICLE 1: SCOPE OF THE AGREEMENT<\/w:t>/,
      'English article heading must be bold italic'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<\/w:rPr>).)*?<w:i\/>(?:(?!<w:b\/>).)*?<\/w:rPr><w:t[^>]*>Prices of goods are discussed/,
      'Regular English body text must be italic and non-bold'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<w:i\/>).)*?<\/w:rPr><w:t[^>]*>41 Thảo Điền/,
      'Vietnamese address must stay upright (non-italic)'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<w:i\/>).)*?<\/w:rPr><w:t[^>]*>0311187079<\/w:t>/,
      'Tax code must stay upright (non-italic)'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<\/w:rPr>).)*?<w:b\/>(?:(?!<w:i\/>).)*?<\/w:rPr><w:t[^>]*>[^<]*216\/AGM-DONG-A\/2026<\/w:t>/,
      'Contract number must be bold and upright'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<\/w:rPr>).)*?<w:b\/>(?:(?!<w:i\/>).)*?<\/w:rPr><w:t[^>]*>0071000912731<\/w:t>/,
      'Bank account number must be bold and upright'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<w:b\/>|<w:i\/>).)*?<\/w:rPr><w:t[^>]*>CONG TY TNHH PHAN PHOI SANH DIEU<\/w:t>/,
      'Bank account holder Vietnamese line must be regular upright'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<\/w:rPr>).)*?<w:i\/>(?:(?!<w:b\/>).)*?<\/w:rPr><w:t[^>]*>GOURMET DISTRIBUTION CO\., LTD<\/w:t>/,
      'Bank account holder English line must be italic and non-bold'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<w:b\/>|<w:i\/>).)*?<\/w:rPr><w:t[^>]*>Ngân hàng TMCP Ngoại Thương Việt Nam \(VIETCOMBANK\)<\/w:t>/,
      'Bank name Vietnamese line must be regular upright'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<\/w:rPr>).)*?<w:i\/>(?:(?!<w:b\/>).)*?<\/w:rPr><w:t[^>]*>Joint Stock Commercial Bank for Foreign Trade of Vietnam \(VIETCOMBANK\)<\/w:t>/,
      'Bank name English translation must be italic and non-bold'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<\/w:rPr>).)*?<w:b\/>(?:(?!<\/w:rPr>).)*?<\/w:rPr><w:t[^>]*>“Bên A”<\/w:t>/,
      'Quoted defined term “Bên A” must be bold'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<\/w:rPr>).)*?<w:b\/>(?:(?!<\/w:rPr>).)*?<\/w:rPr><w:t[^>]*>“Bất Khả Kháng”<\/w:t>/,
      'Quoted defined term “Bất Khả Kháng” must be bold'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<\/w:rPr>).)*?<w:b\/>(?:(?!<\/w:rPr>).)*?<\/w:rPr><w:t[^>]*>104,671,000 VNĐ<\/w:t>/,
      'Monetary amount must be bold'
    );
    assert.match(
      conXml,
      /<w:rPr>(?:(?!<\/w:rPr>).)*?<w:b\/>(?:(?!<\/w:rPr>).)*?<\/w:rPr><w:t[^>]*>50%<\/w:t>/,
      'Percentage highlight must be bold'
    );
    assert.doesNotMatch(
      conXml,
      /<w:tcPr>(?:(?!<\/w:tc>).)*?<\/w:tcPr><w:p\s*\/>\s*<w:p>[^]*?Tài khoản Ngân hàng/,
      'No empty paragraph should precede Tài khoản Ngân hàng in its cell'
    );
    assert.ok(conXml.includes('<w:tblBorders><w:top w:val="none"/>'));

    // 2. Payment Request PDF & DOCX (boxed amount table + embedded PNG logo in header)
    const payPdf = await host.invoke('exportFestivePaymentRequest', [token, contractId, 'PDF', 33701250, 'Thanh toán hợp đồng', tinyPngDataUrl, {
      goodsDesc: 'mặt hàng rượu',
      paymentDate: '2026-12-09'
    }], ctx);
    assert.equal(payPdf.success, true, payPdf.message);
    const payPdfFile = await storage.getFile(payPdf.fileId);
    assert.equal(payPdfFile.content.slice(0, 5).toString('utf8'), '%PDF-');

    const payDocx = await host.invoke('exportFestivePaymentRequest', [token, contractId, 'DOCX', 33701250, 'Thanh toán hợp đồng', tinyPngDataUrl, {
      goodsDesc: 'mặt hàng rượu',
      paymentDate: '2026-12-09'
    }], ctx);
    assert.equal(payDocx.success, true, payDocx.message);
    const payZip = readZipEntries((await storage.getFile(payDocx.fileId)).content);
    assert.ok(payZip.has('word/media/image1.png'), 'Payment request DOCX must embed header PNG logo');
    const payXml = payZip.get('word/document.xml').toString('utf8');
    assert.ok(payXml.includes('GIẤY ĐỀ NGHỊ THANH TOÁN'));
    assert.ok(payXml.includes('w:color="000000"'), 'Payment request amount box must render solid black border');
    assert.ok(payXml.includes('<w:insideH w:val="none"/><w:insideV w:val="none"/>'), 'Amount box must be outer-border only');

    // 3. Appendix PDF & DOCX
    const appRes = await host.invoke('saveFestiveContractAppendix', [token, {
      contractId,
      appendixNumber: '216-PL1',
      deliveryItemsText: 'H02\tGiỏ quà mới\tGiỏ\t15\t600000',
      appendixDate: '2026-12-10',
      revisedAmount: 110000000,
      terms: [{ titleVi: 'Điều chỉnh bổ sung', titleEn: 'Additional adjustment', textVi: 'Bổ sung 5 giỏ quà.', textEn: 'Add 5 hampers.' }]
    }], ctx);
    assert.equal(appRes.success, true, appRes.message);
    const appDocx = await host.invoke('exportFestiveContractAppendix', [token, appRes.appendix.appendixId, 'DOCX', tinyPngDataUrl], ctx);
    assert.equal(appDocx.success, true, appDocx.message);
    const appZip = readZipEntries((await storage.getFile(appDocx.fileId)).content);
    assert.ok(!appZip.has('word/media/image1.png'), 'Appendix DOCX must NOT embed brand logo');
    const appXml = appZip.get('word/document.xml').toString('utf8');
    assert.ok(appXml.includes('PHỤ LỤC HỢP ĐỒNG'));
    assert.ok(appXml.includes('<w:u w:val="single"/>'));

    const listRes = await host.invoke('getFestiveContracts', [token, 'HAN_FESTIVE'], ctx);
    assert.equal(listRes.success, true, listRes.message);
    const listedContract = listRes.contracts.find(c => c.contractId === contractId);
    assert.ok(listedContract, 'Contract should be returned by getFestiveContracts');
    assert.equal(listedContract.appendixCount, 1);
    assert.equal(listedContract.appendices.length, 1);
    assert.equal(listedContract.appendices[0].appendixNumber, '216-PL1');
    assert.equal(listedContract.appendices[0].deliveryItems[0].qty, 15);

    // 3b. Edit & Delete PLHD lifecycle
    const updAppRes = await host.invoke('updateFestiveContractAppendix', [token, appRes.appendix.appendixId, {
      contractId,
      appendixNumber: '216-PL1-REV',
      appendixDate: '2026-12-12',
      revisedAmount: 125000000,
      terms: [{ titleVi: 'Điều chỉnh lần 2', titleEn: 'Second adjustment', textVi: 'Bổ sung 10 giỏ quà.', textEn: 'Add 10 hampers.' }]
    }], ctx);
    assert.equal(updAppRes.success, true, updAppRes.message);
    assert.equal(updAppRes.appendix.appendixNumber, '216-PL1-REV');
    assert.equal(updAppRes.appendix.revisedAmount, 125000000);

    const appDocxRev = await host.invoke('exportFestiveContractAppendix', [token, appRes.appendix.appendixId, 'DOCX', ''], ctx);
    assert.equal(appDocxRev.success, true, appDocxRev.message);
    const appRevXml = readZipEntries((await storage.getFile(appDocxRev.fileId)).content).get('word/document.xml').toString('utf8');
    assert.ok(appRevXml.includes('216-PL1-REV'));
    assert.ok(appRevXml.includes('125,000,000'));

    const app2Res = await host.invoke('saveFestiveContractAppendix', [token, {
      contractId,
      appendixNumber: '216-PL2',
      appendixDate: '2026-12-13',
      revisedAmount: 130000000,
      terms: [{ titleVi: 'Điều khoản thêm', titleEn: 'Extra clause', textVi: 'Giao thêm đợt 2.', textEn: 'Second batch delivery.' }]
    }], ctx);
    assert.equal(app2Res.success, true, app2Res.message);

    const delAppRes = await host.invoke('deleteFestiveContractAppendix', [token, appRes.appendix.appendixId], ctx);
    assert.equal(delAppRes.success, true, delAppRes.message);
    assert.equal(delAppRes.appendixNumber, '216-PL1-REV');

    const afterDelApps = await host.invoke('getFestiveContractAppendices', [token, contractId], ctx);
    assert.equal(afterDelApps.success, true, afterDelApps.message);
    assert.equal(afterDelApps.appendices.length, 1);
    assert.equal(afterDelApps.contract.deliveryItems[0].code, 'H01');
    assert.equal(afterDelApps.appendices[0].appendixNumber, '216-PL2');

    // 4. Liquidation PDF & DOCX (no broken {page}/{pages} footer)
    const liqPdf = await host.invoke('exportFestiveLiquidation', [token, contractId, 'PDF', {
      date: '2026-12-11',
      deliveredAmount: 104671000,
      liquidationAmount: 104671000,
      paidAmount: 52335500
    }, ''], ctx);
    assert.equal(liqPdf.success, true, liqPdf.message);
    assert.equal((await storage.getFile(liqPdf.fileId)).content.slice(0, 5).toString('utf8'), '%PDF-');

    const liqDocx = await host.invoke('exportFestiveLiquidation', [token, contractId, 'DOCX', {
      date: '2026-12-11',
      deliveredAmount: 104671000,
      liquidationAmount: 104671000,
      paidAmount: 52335500
    }, tinyPngDataUrl], ctx);
    assert.equal(liqDocx.success, true, liqDocx.message);
    const liqZip = readZipEntries((await storage.getFile(liqDocx.fileId)).content);
    assert.ok(!liqZip.has('word/media/image1.png'), 'Liquidation DOCX must NOT embed brand logo');
    assert.ok(!liqZip.has('word/footer1.xml'), 'Liquidation DOCX must NOT include broken page-number footer');
    const liqXml = liqZip.get('word/document.xml').toString('utf8');
    assert.ok(!liqXml.includes('{page}') && !liqXml.includes('{pages}'), 'Liquidation XML must not contain literal {page}/{pages}');

    // 5. Update & Delete lifecycle via GasHostPool
    const updRes = await host.invoke('updateFestiveContract', [token, contractId, {
      contractNumber: '216/AGM-DONG-A/2026',
      contractDate: '2026-12-02',
      festiveWarehouse: 'HAN_FESTIVE',
      contractAmount: 110000000,
      contractStatus: 'LIQUIDATED',
      partyA: saved.contract.partyA,
      partyB: saved.contract.partyB,
      terms: saved.contract.terms
    }], ctx);
    assert.equal(updRes.success, true, updRes.message);
    assert.equal(updRes.contract.status, 'LIQUIDATED');

    const delRes = await host.invoke('deleteFestiveContract', [token, contractId], ctx);
    assert.equal(delRes.success, true, delRes.message);
    assert.equal(delRes.deletedAppendices, 1);

    // 6. Hanoi warehouse automatically applies shared Party A profile when partyA is omitted/blank
    const hanSaved = await host.invoke('saveFestiveContract', [token, {
      contractNumber: '217/AGM-HN/2026',
      contractDate: '2026-12-11',
      festiveWarehouse: 'HAN_FESTIVE',
      customer: 'NGÂN HÀNG MIZUHO BANK, LTD.',
      taxCode: '100112140',
      contractAmount: 50000000,
      advancePercent: 50,
      partyA: {},
      partyB: { name: 'NGÂN HÀNG MIZUHO BANK, LTD.', taxCode: '100112140' },
      terms: [{ titleVi: 'ĐIỀU 3: GIAO HÀNG', titleEn: 'ARTICLE 3: DELIVERY', textVi: 'Giao tại Hà Nội.', textEn: 'Deliver in Hanoi.' }]
    }], ctx);
    assert.equal(hanSaved.success, true, hanSaved.message);
    assert.equal(hanSaved.contract.partyA.name, 'CÔNG TY TNHH PHÂN PHỐI SÀNH ĐIỆU');
    assert.equal(hanSaved.contract.partyA.nameEn, 'GOURMET DISTRIBUTION COMPANY LIMITED');
    assert.equal(hanSaved.contract.partyA.representative, 'NGUYỄN SƠN BÌNH');
    assert.equal(hanSaved.contract.partyA.position, 'QUẢN LÝ VẬN HÀNH');
    assert.equal(hanSaved.contract.partyA.authorization, '1811/AGM-UQ ngày 18/11/2026');
    assert.equal(hanSaved.contract.partyA.bankAccountNumber, '0071000912731');
  } finally {
    await host.shutdown();
    await storage.close();
  }
});
