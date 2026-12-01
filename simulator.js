(() => {
  'use strict';
  const TERMS = [36];
  const CALCULATION_RATE = 0.02;

  const OPENING_FEE = 0.05;
  const CREDIT_MINIMUM = 5000000;
  const CREDIT_LIMIT = 20000000;
  const CREDIT_PROJECTS = Object.freeze({
    expansion: 'Expansión',
    inventario: 'Inventario',
    equipo: 'Equipo y operación'
  });
  function credit(amount, months) {
    if (!Number.isFinite(amount) || amount <= 0 || amount > CREDIT_LIMIT || !TERMS.includes(months)) throw new RangeError('Invalid credit scenario');
    const monthly = amount * CALCULATION_RATE / (1 - Math.pow(1 + CALCULATION_RATE, -months));
    const payments = monthly * months;
    // The opening fee is separate from the financed amount.
    const commission = amount * OPENING_FEE;
    return { monthly, payments, interest: payments - amount, commission, partialTotal: payments + commission };
  }
  function amortization(amount, months) {
    const estimate = credit(amount, months);
    const capital = Math.round(amount * 100), payment = Math.round(estimate.monthly * 100);
    let balance = capital;
    const rows = [];
    for (let month = 1; month <= months; month++) {
      const interest = Math.round(balance * CALCULATION_RATE);
      const paid = month === months ? balance + interest : Math.min(payment, balance + interest);
      const principal = paid - interest;
      balance -= principal;
      rows.push({month, payment:paid, interest, principal, balance});
    }
    const payments = rows.reduce((sum, row) => sum + row.payment, 0);
    const commission = Math.round(capital * OPENING_FEE);
    return {rows, capital, payments, interest:payments - capital, commission, total:payments + commission};
  }
  const $ = selector => document.querySelector(selector);
  const dialog = $('#simulator-dialog'), amountInput = $('#sim-amount'), term = $('#sim-term'), currency = $('#sim-currency');
  let creditProject = null;
  // Older page templates may still include other terms. Normalize every entry point.
  term.replaceChildren(new Option('36 meses', '36', true, true));
  term.disabled = true;
  const creditScope = 'Crédito empresarial desde $5 millones y hasta $20 millones MXN a 36 meses. Condiciones según evaluación.';
  let provider = null;
  let factoringDays = null;
  const compactConsultation = document.body.classList.contains('unified-contact') || document.body.classList.contains('sales-preview');
  let inquiryOnly = false, inlineReview = false;
  let mode = 'credit', modeSelected = false, opener = null, step = 'scenario', sending = false;
  const received = new Map();
  const FORM_ENDPOINT = 'https://api.hsforms.com/submissions/v3/integration/submit/9145352/1da292ee-7ccc-42e4-a427-ece646e13e65';
  const drafts = {credit: '5,000,000', MXN: '1,000,000', USD: '100,000'};
  let activeCurrency = 'MXN';
  const parseAmount = text => {
    const clean = text.trim();
    const normalized = clean.replaceAll(',', '');
    return /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(clean) && normalized.split('.')[0].length <= 12
      ? Number(normalized) : NaN;
  };
  function factoring(amount) {
    if (!Number.isFinite(amount) || amount <= 0 || amount > 999999999999.99) throw new RangeError('Invalid factoring scenario');
    const cents = Math.round(amount * 100);
    const advanceCents = Math.floor((cents * 85 + 50) / 100);
    return {advance: advanceCents / 100, retained: (cents - advanceCents) / 100};
  }
  const money = value => new Intl.NumberFormat('es-MX', {style:'currency', currency: mode === 'credit' ? 'MXN' : activeCurrency, currencyDisplay:'code', minimumFractionDigits:2}).format(value);
  const contactOverview = document.createElement('div');
  contactOverview.id = 'sim-contact-overview';
  const contactSummary = $('#sim-summary');
  contactSummary.before(contactOverview);
  contactOverview.append(contactSummary);
  const contactCosts = document.createElement('dl');
  contactCosts.id = 'sim-credit-costs';
  contactCosts.hidden = true;
  contactOverview.append(contactCosts);
  const contactCostNote = document.createElement('p');
  contactCostNote.className = 'sim-credit-cost-note';
  contactCostNote.textContent = 'Importes antes de IVA y otros cargos.';
  contactCostNote.hidden = true;
  contactOverview.append(contactCostNote);
  const backButton = $('#sim-back');

  // The full estimate is generated only after HubSpot accepts this exact inquiry.
  // It is kept in this tab's memory, without contact data in storage or URLs.
  const delivered = document.createElement('section');
  delivered.id = 'sim-delivered-details';
  delivered.className = 'sim-delivered-details';
  delivered.setAttribute('aria-labelledby', 'sim-delivered-title');
  delivered.hidden = true;
  $('.sim-success').after(delivered);
  const receipt = $('.sim-success');
  const originalReceipt = [...receipt.childNodes].map(node => node.cloneNode(true));
  const scheduleNext = dialog.querySelector('.sim-next');
  const scheduleAnchor = document.createComment('Original meeting action position');
  scheduleNext.before(scheduleAnchor);
  const scheduleIntro = scheduleNext.querySelector('p');
  const scheduleLink = scheduleNext.querySelector('a[data-schedule]');
  const scheduleLabel = scheduleLink.firstChild.textContent;
  const clearDetails = () => {
    // Restore the existing action before removing delivered content or switching products.
    scheduleAnchor.after(scheduleNext);
    scheduleIntro.hidden = false;
    scheduleLink.firstChild.textContent = scheduleLabel;
    delivered.hidden = true; delivered.replaceChildren();
    $('#simulator-title').removeAttribute('tabindex');
    if (receipt.classList.contains('sim-receipt-brief')) {
      receipt.replaceChildren(...originalReceipt.map(node => node.cloneNode(true)));
      receipt.classList.remove('sim-receipt-brief');
    }
  };
  function scenarioSnapshot() {
    if (inquiryOnly) return null;
    if (mode === 'suppliers') return provider?.kind === 'term-example' ? {product:mode, currency:'MXN', amount:provider.amount, days:provider.days} : null;
    return {product:mode, currency:mode === 'credit' ? 'MXN' : activeCurrency, amount:parseAmount(amountInput.value), months:Number(term.value), days:factoringDays};
  }
  function creditBalanceChart(schedule, append, format) {
    const chart = append('section', ''); chart.id = 'sim-credit-chart';
    chart.setAttribute('aria-labelledby', 'sim-chart-title');
    const title = append('h3', 'Así baja tu saldo.', chart); title.id = 'sim-chart-title';
    const summary = append('div', '', chart); summary.className = 'sim-chart-summary';
    const label = append('p', '', summary); label.append('Saldo después del ');
    const monthText = append('span', 'mes 1', label); monthText.id = 'sim-chart-month';
    const balance = append('strong', '', summary); balance.id = 'sim-chart-balance';
    const svgNode = (tag, attrs, parent) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
      parent.append(node); return node;
    };
    const plot = svgNode('svg', {viewBox:'0 0 600 130', 'aria-hidden':'true', focusable:'false', class:'sim-balance-plot'}, chart);
    const x = month => 12 + month / schedule.rows.length * 576;
    const y = cents => 12 + (1 - cents / schedule.capital) * 98;
    const points = [{month:0, balance:schedule.capital}, ...schedule.rows];
    const line = points.map((row, index) => (index ? 'L' : 'M') + x(row.month).toFixed(2) + ' ' + y(row.balance).toFixed(2)).join(' ');
    svgNode('path', {d:'M12 12H588 M12 61H588 M12 110H588', class:'sim-chart-grid'}, plot);
    svgNode('path', {d:line + ' L588 110 L12 110 Z', class:'sim-chart-area'}, plot);
    svgNode('path', {d:line, pathLength:1, class:'sim-chart-line'}, plot);
    const guide = svgNode('line', {x1:0,x2:0,y1:12,y2:110,class:'sim-chart-guide'}, plot);
    const dot = svgNode('circle', {cx:0,cy:0,r:5,class:'sim-chart-dot'}, plot);
    const axis = append('div', '', chart); axis.className = 'sim-chart-axis';
    append('span', 'Inicio', axis); append('span', schedule.rows.length + ' meses · saldo $0', axis);
    const sliderLabel = append('label', 'Elige un mes para ver sus pagos', chart);
    sliderLabel.htmlFor = 'sim-chart-range'; sliderLabel.className = 'sr-only';
    const slider = append('input', '', chart);
    slider.id = 'sim-chart-range'; slider.type = 'range'; slider.min = '1'; slider.max = String(schedule.rows.length); slider.step = '1'; slider.value = '1';
    slider.setAttribute('aria-controls', 'sim-chart-month-details'); slider.setAttribute('aria-describedby', 'sim-chart-hint');
    const hint = append('p', 'Desliza para explorar cada mes. Importes en MXN.', chart); hint.id = 'sim-chart-hint';
    const values = append('dl', '', chart); values.id = 'sim-chart-month-details';
    const amounts = {};
    for (const [key, text] of [['payment','Pago del mes'],['principal','A capital'],['interest','Intereses']]) {
      const row = append('div', '', values); append('dt', text, row); amounts[key] = append('dd', '', row); amounts[key].dataset.chartValue = key;
    }
    const compactMoney = cents => new Intl.NumberFormat('es-MX', {style:'currency',currency:'MXN',minimumFractionDigits:2}).format(cents / 100);
    function selectMonth(value) {
      const month = Math.max(1, Math.min(schedule.rows.length, Math.round(Number(value) || 1)));
      const row = schedule.rows[month - 1];
      slider.value = String(month); chart.dataset.month = String(month); monthText.textContent = 'mes ' + month;
      balance.textContent = compactMoney(row.balance); balance.dataset.cents = String(row.balance);
      for (const key of Object.keys(amounts)) { amounts[key].textContent = compactMoney(row[key]); amounts[key].dataset.cents = String(row[key]); }
      guide.setAttribute('x1', x(month)); guide.setAttribute('x2', x(month));
      dot.setAttribute('cx', x(month)); dot.setAttribute('cy', y(row.balance));
      slider.setAttribute('aria-valuetext', 'Mes ' + month + ' de ' + schedule.rows.length + '. Pago ' + format(row.payment / 100) + '; capital ' + format(row.principal / 100) + '; intereses ' + format(row.interest / 100) + '; saldo ' + format(row.balance / 100));
      delivered.querySelectorAll('tbody tr[data-month]').forEach(tr => tr.classList.toggle('is-chart-month', Number(tr.dataset.month) === month));
    }
    slider.addEventListener('input', () => selectMonth(slider.value));
    plot.addEventListener('click', event => {
      const rect = plot.getBoundingClientRect();
      if (!rect.width) return;
      selectMonth(((event.clientX - rect.left) / rect.width * 600 - 12) / 576 * schedule.rows.length);
    });
    return {element:chart, selectMonth};
  }
  function showConfirmedDetails(snapshot) {
    clearDetails();
    if (!snapshot) return;
    const append = (tag, text, parent = delivered) => {
      const node = document.createElement(tag); node.textContent = text; parent.append(node); return node;
    };
    $('#simulator-title').textContent = snapshot.product === 'credit' ? 'Tu tabla está lista.' : 'Recibimos tu consulta.';
    $('#simulator-intro').textContent = snapshot.product === 'credit'
      ? 'Consulta tus pagos estimados y el desglose de tu escenario.'
      : snapshot.product === 'factoring' ? 'Revisaremos tus facturas y te indicaremos el siguiente paso.' : 'Revisaremos tu compra y el plazo que necesitas.';
    receipt.replaceChildren(); receipt.classList.add('sim-receipt-brief');
    receipt.hidden = snapshot.product === 'credit';
    if (snapshot.product === 'credit') {
      $('#simulator-title').tabIndex = -1;
    } else {
      const confirmation = append('p', 'Recibimos tu consulta. Te contactamos a la brevedad', receipt);
      confirmation.append(' desde ');
      const email = append('a', 'hola@centraliafinanciera.com', confirmation); email.href = 'mailto:hola@centraliafinanciera.com';
      confirmation.append('.');
      append('p', scenario(), receipt).className = 'sim-confirmed-scenario';
      append('p', 'El envío no implica una aprobación de financiamiento.', receipt);
    }
    const format = value => new Intl.NumberFormat('es-MX', {style:'currency', currency:snapshot.currency, currencyDisplay:'code', minimumFractionDigits:2}).format(value);
    const heading = append('h3', 'Detalle de tu estimación'); heading.id = 'sim-delivered-title';
    if (snapshot.product === 'credit') heading.className = 'sr-only';
    const breakdown = append('dl', '');
    const addRow = (label, value) => { const row = append('div', '', breakdown); append('dt', label, row); append('dd', value, row); };
    if (snapshot.product === 'credit') {
      const schedule = amortization(snapshot.amount, snapshot.months);
      const chart = creditBalanceChart(schedule, append, format); breakdown.before(chart.element);
      addRow('Crédito solicitado', format(schedule.capital / 100));
      addRow('Plazo', snapshot.months + ' meses');
      addRow('Intereses estimados del plazo', format(schedule.interest / 100));
      addRow('Suma de mensualidades', format(schedule.payments / 100));
      addRow('Apertura del 5% · pago único separado', format(schedule.commission / 100));
      addRow('Mensualidades + apertura, antes de impuestos', format(schedule.total / 100));
      const details = append('details', '');
      details.open = true;
      chart.element.before(details);
      details.after(scheduleNext);
      scheduleIntro.hidden = true;
      scheduleLink.firstChild.textContent = 'Revisar esta estimación con Centralia ';
      append('summary', 'Tabla de amortización estimada', details);
      const hint = append('p', 'Desliza para ver Capital e Intereses.', details); hint.className = 'sim-table-hint';
      const wrapper = append('div', '', details); wrapper.className = 'sim-table-scroll'; wrapper.tabIndex = 0;
      wrapper.setAttribute('role', 'region'); wrapper.setAttribute('aria-label', 'Tabla de amortización estimada; desplazamiento horizontal');
      const table = append('table', '', wrapper);
      append('caption', snapshot.months + ' pagos estimados · MXN · antes de impuestos y otros cargos', table);
      const columns = append('colgroup', '', table);
      for (let i = 0; i < 5; i++) append('col', '', columns);
      const header = append('tr', '', append('thead', '', table));
      ['Mes', 'Pago', 'Saldo', 'Capital', 'Intereses'].forEach(label => { append('th', label, header).scope = 'col'; });
      const body = append('tbody', '', table);
      for (const row of schedule.rows) {
        const tr = append('tr', '', body); tr.dataset.month = String(row.month);
        append('th', String(row.month), tr).scope = 'row';
        for (const key of ['payment','balance','principal','interest']) {
          const cell = append('td', new Intl.NumberFormat('es-MX', {minimumFractionDigits:2, maximumFractionDigits:2}).format(row[key] / 100), tr);
          cell.dataset.cents = String(row[key]);
        }
      }
      chart.selectMonth(1);
      append('p', '2% mensual sobre el saldo pendiente. La apertura se paga por separado y no se financia. La última mensualidad ajusta el redondeo de centavos. No incluye IVA, seguros ni otros cargos; no equivale al CAT ni a una cotización aprobada.').className = 'sim-delivered-note';
    } else if (snapshot.product === 'factoring') {
      const result = factoring(snapshot.amount);
      addRow('Valor de las facturas', format(snapshot.amount));
      addRow('Hasta 85% de anticipo, antes de costos', format(result.advance));
      addRow('15% remanente al cobro, antes de costos', format(result.retained));
      if (snapshot.days) addRow('Cobro previsto', snapshot.days + ' días');
      append('p', 'El 15% es un remanente, no una comisión. El monto neto, los costos y la liberación del remanente se confirman al evaluar las facturas y la propuesta. No se incluye una tabla de amortización: esta operación depende del cobro de las facturas.').className = 'sim-delivered-note';
    } else {
      const capital = Math.round(snapshot.amount * 100);
      const interest = Math.round(capital * .015 * snapshot.days / 30);
      addRow('Compra a financiar', format(capital / 100));
      addRow('Plazo solicitado', snapshot.days + ' días');
      addRow('Tasa del cálculo', '1.5% mensual simple · base de 30 días');
      addRow('Interés estimado', format(interest / 100));
      addRow('Comisión de apertura', 'Sin comisión');
      addRow('Capital + interés estimado', format((capital + interest) / 100));
      append('p', 'Antes de impuestos y otros cargos. Con la línea aprobada, tu empresa instruye el pago al proveedor. Después devuelve el capital y los intereses a la financiera, por transferencia y en la fecha que confirme la propuesta. El cálculo no autoriza el monto ni el plazo.').className = 'sim-delivered-note';
    }
    delivered.hidden = false;
  }

  function updateContactOverview() {
    const showsCredit = mode === 'credit' && step === 'contact' && !inquiryOnly;
    // Pago a proveedores: muestra en el formulario el interés y el total que el visitante acaba de calcular.
    // Solo se muestran; el mensaje que llega a HubSpot no cambia.
    const showsSupplier = mode === 'suppliers' && step === 'contact' && provider?.kind === 'term-example';
    contactCosts.hidden = !(showsCredit || showsSupplier);
    contactCostNote.hidden = !(showsCredit || showsSupplier);
    contactCosts.replaceChildren();
    contactOverview.classList.toggle('has-credit-costs', showsCredit || showsSupplier);
    backButton.classList.toggle('sim-summary-edit', showsCredit);
    if (showsSupplier) {
      const capitalCents = Math.round(provider.amount * 100);
      const interestCents = Math.round(capitalCents * 0.015 * provider.days / 30);
      const mxn = value => new Intl.NumberFormat('es-MX', {style:'currency', currency:'MXN', currencyDisplay:'code', minimumFractionDigits:2}).format(value);
      for (const [label, value] of [['Interés estimado · ' + provider.days + ' días', interestCents / 100], ['Capital + interés estimado', (capitalCents + interestCents) / 100]]) {
        const row = document.createElement('div');
        const name = document.createElement('dt');
        const amount = document.createElement('dd');
        name.textContent = label;
        amount.textContent = mxn(value);
        row.append(name, amount);
        contactCosts.append(row);
      }
      contactCostNote.textContent = '1.5% mensual, sin comisión de apertura. Antes de impuestos y otros cargos.';
      $('#sim-lead-submit').after(backButton);
      return;
    }
    contactCostNote.textContent = 'Importes antes de IVA y otros cargos.';
    if (!showsCredit) {
      $('#sim-lead-submit').after(backButton);
      return;
    }
    const figures = credit(parseAmount(amountInput.value), Number(term.value));
    for (const [label, value] of [['Pago mensual estimado', figures.monthly], ['Apertura del 5% · pago único', figures.commission]]) {
      const row = document.createElement('div');
      const name = document.createElement('dt');
      const amount = document.createElement('dd');
      name.textContent = label;
      amount.textContent = money(value);
      row.append(name, amount);
      contactCosts.append(row);
    }
    contactOverview.append(backButton);
    backButton.textContent = 'Modificar monto';
  }
  const save = () => { if(!inquiryOnly)drafts[mode === 'credit' ? 'credit' : activeCurrency] = amountInput.value; };
  function render() {
    if (inquiryOnly) {
      $('#sim-error').hidden=true;$('#sim-proposal').hidden=true;
      $('#sim-results').replaceChildren();$('#sim-results').hidden=true;
      return;
    }
    if (mode === 'suppliers') {
      $('#sim-error').hidden=true;
      $('#sim-results').hidden=false;
      $('#sim-results').textContent=step==='result'?scenario():'';
      return;
    }
    const amount = parseAmount(amountInput.value);
    const exceedsCreditLimit = mode === 'credit' && amount > CREDIT_LIMIT;
    const belowCreditMinimum = mode === 'credit' && Number.isFinite(amount) && amount > 0 && amount < CREDIT_MINIMUM;
    const valid = Number.isFinite(amount) && amount > 0 && amount <= 999999999999.99 && !exceedsCreditLimit && !belowCreditMinimum && (mode !== 'credit' || TERMS.includes(Number(term.value)));
    $('#sim-error').hidden = valid;
    $('#sim-proposal').hidden = !exceedsCreditLimit;
    $('.sim-calculate').hidden = exceedsCreditLimit;
    $('#sim-results').hidden = !valid;
    amountInput.setAttribute('aria-invalid', String(!valid));
    term.setAttribute('aria-invalid', String(mode === 'credit' && !TERMS.includes(Number(term.value))));
    if (!valid) {
      $('#sim-results').replaceChildren();
      $('#sim-error').textContent = belowCreditMinimum ? 'El monto mínimo para Crédito empresarial es de $5 millones MXN.' : exceedsCreditLimit ? creditScope : mode === 'credit' && !TERMS.includes(Number(term.value)) ? 'El plazo del cálculo es de 36 meses.' : mode === 'credit' ? 'Escribe un monto desde $5 millones y hasta $20 millones MXN.' : 'Escribe un monto mayor a cero, de hasta 12 dígitos. Las comas se agregan automáticamente; para centavos usa punto y hasta dos decimales.';
      return;
    }
    if (step !== 'result') { $('#sim-results').replaceChildren(); return; }
    const fragment = document.createDocumentFragment();
    const add = (tag, cls, text, parent=fragment) => { const e=document.createElement(tag); e.className=cls; e.textContent=text; parent.append(e); return e; };
    const rows = [];
    if (mode === 'credit') {
      const result = credit(amount, Number(term.value));
      add('p','sim-payment-label',`Mensualidad estimada · ${term.value} meses`);
      add('p','sim-payment',money(result.monthly));
      add('p','sim-result-note','Estimación con 2% mensual y 5% de apertura por separado. Antes de IVA, seguros y otros cargos. Las condiciones finales se confirman en la propuesta.');
      rows.push(['Capital solicitado',amount],['Apertura del 5% · pago único separado',result.commission]);
    } else {
      const result = factoring(amount);
      add('p','sim-payment-label','Anticipo estimado de hasta 85%');
      add('p','sim-payment',money(result.advance));
      add('p','sim-result-note','Antes de costos y sujeto a elegibilidad. No es un importe neto autorizado.');
      rows.push(['Valor de las facturas',amount],['Retención inicial de 15%, ajustada por redondeo',result.retained]);
    }
    const dl = add('dl','sim-breakdown','');
    rows.forEach(([label,value])=>{const row=add('div','','',dl);add('dt','',label,row);add('dd','',money(value),row);});
    $('#sim-results').replaceChildren(fragment);
  }
  function selectMode(next) {
    creditProject = null;
    factoringDays = null;
    if(mode!=='suppliers' && modeSelected)save(); mode = next === 'factoring' ? 'factoring' : 'credit';
    modeSelected = true;
    inquiryOnly=false;inlineReview=false;
    amountInput.value = drafts[mode === 'credit' ? 'credit' : activeCurrency];
    $('#simulator-title').textContent = mode === 'credit' ? 'Simula tu crédito.' : 'Calcula tu anticipo.';
    $('#simulator-intro').textContent = mode === 'credit' ? 'Indica el monto para estimar tus pagos a 36 meses.' : 'Indica el valor de tus facturas. Consulta el anticipo estimado sin compartir datos personales.';
    $('#sim-amount-label').textContent = mode === 'credit' ? 'Monto de crédito · MXN' : 'Valor de las facturas';
    $('#sim-term-field').hidden = mode !== 'credit'; $('#sim-currency-field').hidden = mode === 'credit';
    $('#sim-credit-assumptions').hidden = mode !== 'credit'; $('#sim-factoring-note').hidden = mode === 'credit';
    $('#sim-scope').textContent = mode === 'credit' ? creditScope : 'Para facturas elegibles de productos o servicios entregados y aceptados. Moneda y porcentaje sujetos a evaluación.';
    setStep('scenario');
  }
  function setStep(next) {
    clearDetails();
    step = next;
    dialog.dataset.product = mode;
    dialog.dataset.step = next;
    $('.sim-steps').hidden=mode==='suppliers'||inlineReview||inquiryOnly;
    $('#sim-back').textContent=mode==='suppliers'?'← Ajustar mi compra':'← Ajustar monto';
    $('#sim-new').textContent=mode==='suppliers'?'← Volver a mi compra':'← Ajustar mi simulación';
    $('#sim-credit-assumptions').hidden = mode !== 'credit' || next === 'contact';
    $('#sim-factoring-note').hidden = mode !== 'factoring' || next === 'contact';
    $('#simulator-title').textContent = next === 'contact' ? 'Solicita asesoría.' : next === 'result' ? 'Tu estimación.' : mode === 'credit' ? 'Simula tu crédito.' : 'Calcula tu anticipo.';
    $('#simulator-intro').textContent = next === 'contact' ? 'Si quieres que revisemos tu escenario, comparte tus datos y autoriza el contacto.' : next === 'result' ? 'Un punto de partida para conversar. La propuesta final depende de la evaluación de tu empresa.' : mode === 'credit' ? 'Indica el monto para estimar tus pagos a 36 meses.' : 'Indica el valor de tus facturas. Consulta el anticipo estimado sin compartir datos personales.';
    $('#sim-scenario').hidden = next !== 'scenario';
    $('#sim-contact').hidden = next !== 'contact';
    $('#sim-result-panel').hidden = next !== 'result';
    document.querySelectorAll('[data-step]').forEach(el => {
      if (el.dataset.step === next) el.setAttribute('aria-current', 'step');
      else el.removeAttribute('aria-current');
    });
    if(mode==='suppliers'){
      $('#simulator-title').textContent=next==='contact'?'Revisemos tu compra.':'Tu compra.';
      $('#simulator-intro').textContent=next==='contact'?(provider?.kind==='term-example'?'Comparte tus datos para revisar la compra y el plazo que necesitas. Las condiciones se confirman después de la evaluación.':'Comparte tus datos para revisar el monto y las fechas con Centralia. No es una cotización ni una aprobación.'):'Recibimos tu consulta. Conserva estos datos para la conversación.';
    }
    if(compactConsultation && next==='contact' && mode!=='suppliers'){
      $('#simulator-title').textContent=mode==='credit'?'Revisemos tu financiamiento.':'Revisemos tus facturas.';
      $('#simulator-intro').textContent=mode==='credit'?'Te contactaremos para conocer tu proyecto y orientar la revisión.':'Te contactaremos para revisar tus facturas y explicarte qué preparar.';
      $('#sim-back').textContent=inquiryOnly?'← Volver a la página':'← Ajustar mi escenario';
    }
    if (mode === 'credit' && next === 'contact') {
      $('#simulator-title').textContent = 'Revisemos tu crédito.';
      $('#simulator-intro').textContent = 'Centralia te contactará a la brevedad para revisar tu caso.';
    }
    if (next === 'contact' && !inquiryOnly && (mode !== 'suppliers' || provider?.kind === 'term-example')) {
      if (mode === 'credit') $('#simulator-intro').textContent = 'Deja tus datos para ver tu tabla de pagos estimada.';
      else $('#simulator-intro').textContent += ' Al enviar, verás el desglose de esta estimación.';
    }
    $('#sim-lead-submit').firstChild.textContent = mode === 'credit' ? (inquiryOnly ? 'Solicitar revisión ' : 'Enviar y ver mi tabla ') : 'Enviar mi consulta ';
    if(compactConsultation && (inlineReview||inquiryOnly))$('#sim-new').textContent=inquiryOnly?'← Volver a la página':'← Ajustar mi escenario';
    const supplierReceived=mode==='suppliers'&&!!$('[data-supplier-confirmation]');
    if((compactConsultation||supplierReceived) && next==='result' && !$('.sim-success').hidden){
      $('#simulator-title').textContent='Ahora, lo revisamos contigo.';
      $('#simulator-intro').textContent='Tu consulta es el primer paso. No necesitas iniciar ningún registro adicional.';
      $('.sim-confirmed-scenario').textContent=scenario();
      $('.sim-steps').hidden=true;
      $('#sim-credit-assumptions').hidden=true;
      $('#sim-factoring-note').hidden=true;
    }
    updateContactOverview();
    render();
    if((compactConsultation||supplierReceived) && next==='result' && !$('.sim-success').hidden)$('#sim-results').hidden=true;
  }
  document.querySelectorAll('[data-simulate]').forEach(button=>button.addEventListener('click',()=>{
    opener = button;
    if (!sending) selectMode(button.dataset.simulate);
    if (!$('#mobile-nav').hidden) $('.menu-toggle').click();
    dialog.showModal(); dialog.scrollTop=0;document.body.classList.add('modal-open');
    (sending ? $('#sim-send-status') : amountInput).focus({preventScroll:true});
  }));
  document.addEventListener('centralia:credit-review', event => {
    if(sending)return;
    const data=event.detail;
    if(!data||!Number.isFinite(data.amount)||data.amount<CREDIT_MINIMUM||data.amount>CREDIT_LIMIT||!TERMS.includes(data.months))return;
    selectMode('credit');
    creditProject = Object.hasOwn(CREDIT_PROJECTS, data.project) ? CREDIT_PROJECTS[data.project] : null;
    $('#sim-scope').textContent=creditScope;
    amountInput.value=new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(data.amount);
    term.value=String(data.months);save();
    inlineReview=true;
    opener=data.opener instanceof HTMLElement?data.opener:document.getElementById('credit-inline-review');
    $('#sim-summary').textContent=scenario();
    $('#sim-send-error').hidden=true;$('#sim-send-status').textContent='';$('.sim-success').hidden=true;
    $('#sim-request-advice').hidden=false;
    setStep('contact');
    if(!$('#mobile-nav').hidden)$('.menu-toggle').click();
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;document.body.classList.add('modal-open');$('#lead-name').focus({preventScroll:true});
  });
  document.addEventListener('centralia:factoring-review', event => {
    if(sending)return;const data=event.detail;
    if(!data||!Number.isFinite(data.amount)||data.amount<=0||data.amount>999999999999.99||!['MXN','USD'].includes(data.currency)||!Number.isInteger(data.days)||data.days<1||data.days>365)return;
    selectMode('factoring');activeCurrency=data.currency;currency.value=data.currency;factoringDays=data.days;
    amountInput.value=new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(data.amount);save();
    inlineReview=true;
    opener=data.opener instanceof HTMLElement?data.opener:document.getElementById('factoring-inline-review');
    $('#sim-summary').textContent=scenario();$('#sim-send-error').hidden=true;$('#sim-send-status').textContent='';$('.sim-success').hidden=true;$('#sim-request-advice').hidden=false;
    setStep('contact');if(!$('#mobile-nav').hidden)$('.menu-toggle').click();if(!dialog.open)dialog.showModal();dialog.scrollTop=0;document.body.classList.add('modal-open');$('#lead-name').focus({preventScroll:true});
  });
  document.addEventListener('centralia:product-inquiry',event=>{
    if(sending||!compactConsultation)return;
    const data=event.detail;if(!data||!['credit','factoring'].includes(data.product))return;
    selectMode(data.product);inquiryOnly=true;inlineReview=true;
    if (mode === 'credit' && Object.hasOwn(CREDIT_PROJECTS, data.project)) creditProject = CREDIT_PROJECTS[data.project];
    // No default amount, date, or currency is attached to a direct consultation.
    opener=data.opener instanceof HTMLElement?data.opener:null;
    $('#sim-summary').textContent=scenario();$('#sim-send-error').hidden=true;$('#sim-send-status').textContent='';$('.sim-success').hidden=true;$('#sim-request-advice').hidden=false;
    setStep('contact');if(!$('#mobile-nav').hidden)$('.menu-toggle').click();if(!dialog.open)dialog.showModal();dialog.scrollTop=0;document.body.classList.add('modal-open');$('#lead-name').focus({preventScroll:true});
  });
  document.addEventListener('centralia:provider-scenario', event=>{
    if(sending)return;
    const data=event.detail;
    if(!data)return;
    const isTermExample=data.kind==='term-example';
    if(isTermExample){
      if(!Number.isFinite(data.amount)||data.amount<=0||data.amount>999999999999.99||data.currency!=='MXN'||!Number.isInteger(data.days)||data.days<15||data.days>60)return;
    }else if(!/^\d{4}-\d{2}-\d{2}$/.test(data.payment)||!/^\d{4}-\d{2}-\d{2}$/.test(data.collection)||!Number.isFinite(data.days))return;
    if(mode!=='suppliers')save();
    if(data.amount!==undefined&&(!Number.isFinite(data.amount)||data.amount<=0||data.amount>999999999999.99||data.currency!=='MXN'))return;
    provider=isTermExample?{kind:'term-example',amount:data.amount,days:data.days}:{payment:data.payment,collection:data.collection,days:data.days,amount:data.amount??null};mode='suppliers';
    inquiryOnly=false;inlineReview=false;
    opener=data.opener instanceof HTMLElement?data.opener:document.querySelector('[data-calendar-review]')||document.querySelector('[data-payment-planner] button');
    $('#sim-summary').textContent=scenario();$('#sim-send-error').hidden=true;$('#sim-send-status').textContent='';$('.sim-success').hidden=true;$('#sim-request-advice').hidden=false;
    setStep('contact');dialog.showModal();dialog.scrollTop=0;document.body.classList.add('modal-open');$('#lead-name').focus({preventScroll:true});
  });
  dialog.addEventListener('close' ,()=>opener?.focus({preventScroll:true}));
  amountInput.addEventListener('input', () => {
    const text = amountInput.value;
    const caret = amountInput.selectionStart ?? text.length;
    const raw = text.replaceAll(',', '');
    // Format only unambiguous numbers; leave invalid text for validation.
    if (/^\d*(?:\.\d{0,2})?$/.test(raw)) {
      const position = text.slice(0, caret).replaceAll(',', '').length;
      const [integer, decimal] = raw.split('.');
      const formatted = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (decimal !== undefined ? '.' + decimal : '');
      amountInput.value = formatted;
      let index = 0, seen = 0;
      while (index < formatted.length && seen < position) {
        if (formatted[index] !== ',') seen++;
        index++;
      }
      amountInput.setSelectionRange(index, index);
    }
    $('#sim-proposal').hidden = true;
    $('.sim-calculate').hidden = false;
    $('#sim-error').hidden = true;
    amountInput.removeAttribute('aria-invalid');
    $('#sim-results').replaceChildren();
  });
  amountInput.addEventListener('blur', () => {
    const value = parseAmount(amountInput.value);
    if (Number.isFinite(value) && value > 0) amountInput.value = new Intl.NumberFormat('en-US', {maximumFractionDigits:2}).format(value);
    render();
  });
  term.addEventListener('change',render);
  currency.addEventListener('change',()=>{save();activeCurrency=currency.value==='USD'?'USD':'MXN';amountInput.value=drafts[activeCurrency];render();});
  function scenario() {
    const creditDescription = creditProject ? 'Crédito empresarial · ' + creditProject : 'Crédito empresarial';
    if(inquiryOnly)return (mode==='credit'?creditDescription:'Factoraje')+' · Consulta sin monto definido. Lo revisamos contigo.';
    if(mode==='suppliers'&&provider.kind==='term-example')return 'Pago a proveedores · Compra por '+new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN',currencyDisplay:'code'}).format(provider.amount)+' · Plazo a revisar: '+provider.days+' días. Sujeto a evaluación; no es un plazo autorizado.';
    if(mode==='suppliers')return 'Pago a proveedores'+(provider.amount===null?'':' · Compra por '+new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN',currencyDisplay:'code'}).format(provider.amount))+' · Pago: '+new Date(provider.payment+'T12:00:00').toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'})+' · Cobro previsto: '+new Date(provider.collection+'T12:00:00').toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'})+' · '+(provider.days<0?'Cobro previsto '+Math.abs(provider.days)+' días antes del pago':provider.days===0?'Pago y cobro el mismo día':'Diferencia: '+provider.days+' días')+'. Intervalo de planeación, no plazo autorizado.';
    const amount = parseAmount(amountInput.value);
    return mode === 'credit'
      ? creditDescription + ' · ' + money(amount) + ' · ' + term.value + ' meses'
      : 'Factoraje · Facturas por ' + money(amount) + (factoringDays ? ' · Cobro previsto en '+factoringDays+' días; plazo sujeto a evaluación.' : '');
  }
  function scenarioMessage() {
    const amount = parseAmount(amountInput.value);
    const figures = mode === 'credit' && !inquiryOnly ? credit(amount, Number(term.value)) : null;
    return [
      'Solicitud web PYME — Centralia Financiera', scenario(),
      inquiryOnly ? 'Consulta directa: sin importe, moneda ni plazo indicados por el visitante.' : mode==='suppliers' ? (provider.kind==='term-example'?'Consulta desde el simulador de Pago a proveedores. Monto y plazo solicitados sujetos a evaluación. Impuestos y otros cargos, si aplican, se confirman en la propuesta. No es una aprobación.':'Fecha de pago al proveedor: '+provider.payment+'\nFecha prevista de cobro: '+provider.collection+'\nRevisión de compra; sin cálculo de tasa, costo ni monto de financiamiento autorizado.') : figures ? 'Mensualidad ilustrativa: ' + money(figures.monthly) + '. Tasa ilustrativa: 2% mensual. Comisión: ' + (figures.commission===null?'por confirmar, no incluida':money(figures.commission)) + '. Antes de IVA y otros cargos.' : 'Anticipo ilustrativo hasta 85%: ' + money(factoring(amount).advance) + ', antes de costos.',
      'Declara representar una persona moral.',
      'Autorizó guardar datos y escenario en HubSpot y ser contactado para atender su solicitud.',
      'Fecha de autorización: ' + new Date().toISOString(),
      'Estimación orientativa. No es una oferta, aprobación o cotización definitiva.'
    ].join('\n');
  }
  $('#simulator-form').addEventListener('submit', event => {
    event.preventDefault(); render();
    if (!$('#sim-error').hidden) { (mode === 'credit' && !TERMS.includes(Number(term.value)) ? term : amountInput).focus(); return; }
    $('#sim-summary').textContent = scenario();
    $('#sim-send-error').hidden = true;
    $('#sim-send-status').textContent = '';
    $('.sim-success').hidden = true;
    $('#sim-request-advice').hidden = false;
    setStep('result'); $('#sim-results').focus({preventScroll:true}); dialog.scrollTop = 0;
  });
  $('#sim-request-advice').addEventListener('click', () => {
    setStep('contact'); $('#lead-name').focus({preventScroll:true}); dialog.scrollTop = 0;
  });
  const goBack = () => {
    if(sending)return;
    if(inlineReview||inquiryOnly){
      dialog.close();
      if(!inquiryOnly){const target=mode==='credit'?$('#credit-inline-amount'):$('#factoring-inline-amount');target?.scrollIntoView({block:'center',behavior:'instant'});target?.focus({preventScroll:true});}
      return;
    }
    if(mode==='suppliers'){dialog.close();return;}
    setStep('scenario');amountInput.focus({preventScroll:true});dialog.scrollTop=0;
  };
  $('#sim-back').addEventListener('click', goBack);
  $('#sim-new').addEventListener('click', goBack);
  const phone = $('#lead-phone');
  phone.addEventListener('input', () => phone.setCustomValidity(''));
  ['lead-name', 'lead-company'].forEach(id => $('#'+id).addEventListener('input', () => $('#'+id).setCustomValidity('')));
  $('#sim-lead-form').addEventListener('submit', async event => {
    event.preventDefault(); if (sending || step !== 'contact') return;
    render();
    if (!$('#sim-error').hidden) { goBack(); return; }
    const form = event.currentTarget;
    ['lead-name','lead-company','lead-email','lead-phone'].forEach(id => { $('#'+id).value = $('#'+id).value.trim(); });
    const digits = phone.value.replace(/\D/g,'');
    phone.setCustomValidity(digits.length >= 10 && digits.length <= 15 && /^\+?[()\d\s.-]+$/.test(phone.value) ? '' : 'Escribe un teléfono válido de 10 a 15 dígitos. Usa + solo al inicio del código de país.');
    ['lead-name', 'lead-company'].forEach(id => $('#'+id).setCustomValidity($('#'+id).value.length >= 2 ? '' : 'Escribe al menos dos caracteres, sin contar espacios al inicio o al final.'));
    if (!form.reportValidity()) return;
    $('#sim-send-error').hidden = true;
    const values = { email: $('#lead-email').value, firstname: $('#lead-name').value, company: $('#lead-company').value, phone: phone.value, message: scenarioMessage() };
    const key = JSON.stringify([values.email.toLowerCase(),values.firstname,values.company,values.phone,scenario()]);
    const submittedScenario = scenarioSnapshot();
    const focusReceipt=()=>{const target=!delivered.hidden && mode==='credit' ? $('#simulator-title') : $('.sim-success:not([hidden])[tabindex]');(target||$('#sim-results')).focus({preventScroll:true});};
    if (received.has(key)) { $('.sim-success').hidden = false; $('#sim-request-advice').hidden = true; setStep('result'); showConfirmedDetails(received.get(key)); focusReceipt(); return; }
    sending = true; $('#sim-lead-fields').disabled = true; backButton.disabled = true;
    form.setAttribute('aria-busy','true');
    $('#sim-send-status').textContent = 'Guardando tu solicitud…';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    // HubSpot's visitor cookie travels only with measurement on and current analytics consent (pixel.js),
    // checked now, at submit time. Consent to process the request is not consent to analytics.
    let analyticsAllowed = false;
    try { analyticsAllowed = typeof window.__centraliaAnalyticsAllowed === 'function' && window.__centraliaAnalyticsAllowed() === true; } catch {}
    const hubspotToken = analyticsAllowed ? (/(?:^|;\s*)hubspotutk=([0-9a-f]{32})(?:;|$)/.exec(document.cookie) || [])[1] : undefined;
    try {
      const response = await fetch(FORM_ENDPOINT, {
        method:'POST', headers:{'Content-Type':'application/json'}, signal:controller.signal,
        body:JSON.stringify({
          fields: Object.entries(values).map(([name,value])=>({objectTypeId:'0-1',name,value})),
          context:{
            ...(/^https?:$/.test(location.protocol) ? {pageUri:location.origin + location.pathname} : {}),
            ...(hubspotToken ? {hutk:hubspotToken} : {}),
            pageName:mode==='suppliers'?'Centralia PYME | Consulta de pago a proveedores':'Centralia PYME | Simulación de ' + (mode === 'credit' ? 'crédito' : 'factoraje')
          },
          legalConsentOptions:{consent:{consentToProcess:true,text:$('#lead-consent').nextElementSibling.textContent}}
        })
      });
      if (!response.ok) throw new Error('submission_failed');
      received.set(key, submittedScenario); $('.sim-success').hidden = false; $('#sim-request-advice').hidden = true; $('#sim-send-status').textContent = '';
      try { document.dispatchEvent(new CustomEvent('centralia:lead-confirmed', {detail: {source: mode === 'credit' ? 'simulator-credit' : mode==='suppliers'?'supplier-calendar':'simulator-factoring', submissionId: 'simulator-' + received.size}})); } catch { /* Optional measurement must never affect form success. */ }
      setStep('result'); dialog.scrollTop = 0;
      showConfirmedDetails(submittedScenario);
      if (dialog.open) focusReceipt();
    } catch (error) {
      $('#sim-send-status').textContent = '';
      $('#sim-send-error').textContent = 'No pudimos confirmar el envío. Tus datos siguen aquí: revisa tu conexión e inténtalo de nuevo. También puedes contactarnos por WhatsApp desde la página.';
      $('#sim-send-error').hidden = false;
    } finally {
      clearTimeout(timeout); sending = false; $('#sim-lead-fields').disabled = false; backButton.disabled = false; form.removeAttribute('aria-busy');
    }
  });
  render();
  // Only pure arithmetic is exposed. Contact details stay in memory and are submitted solely with visitor consent.
  window.CENTRALIA_SIMULATION = Object.freeze({credit, factoring, amortization});
})();
