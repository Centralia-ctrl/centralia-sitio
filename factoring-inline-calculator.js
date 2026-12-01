/* No rates or costs are invented. Uses the site's approved 85% gross example. */
(() => {
 'use strict';
 const root=document.getElementById('simulador-factoraje');if(!root)return;
 const amount=root.querySelector('#factoring-inline-amount'),range=root.querySelector('#factoring-inline-range'),currency=root.querySelector('#factoring-inline-currency'),days=root.querySelector('#factoring-inline-days');
 const error=root.querySelector('#factoring-inline-error'),result=root.querySelector('#factoring-inline-result'),review=root.querySelector('#factoring-inline-review');
 const format=n=>new Intl.NumberFormat('es-MX',{style:'currency',currency:currency.value,currencyDisplay:'code',minimumFractionDigits:2}).format(n);
 const parse=s=>/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s.trim())?Number(s.trim().replaceAll(',','')):NaN;
 const drafts={MXN:'500,000',USD:'100,000'},rangeSettings={MXN:{base:100000000,step:100000,increment:100000000},USD:{base:500000,step:5000,increment:500000}};let activeCurrency='MXN',hasChosenScenario=false;
 function formatScaleLimit(value){if(value%1000000===0){const millions=value/1000000;return `${millions} ${millions===1?'millón':'millones'} ${currency.value}`;}if(value%1000===0)return `${new Intl.NumberFormat('es-MX').format(value/1000)} mil ${currency.value}`;return `${new Intl.NumberFormat('es-MX').format(value)} ${currency.value}`;}
 function updateRangeScale(principal=0){const settings=rangeSettings[currency.value],max=Math.max(settings.base,Math.ceil(principal/settings.increment)*settings.increment),step=Math.max(settings.step,Math.ceil((max/1000)/settings.step)*settings.step);range.max=String(max);range.step=String(step);root.querySelector('#factoring-inline-range-max').textContent='Escala hasta '+formatScaleLimit(max);root.querySelector('#factoring-inline-range-note').textContent=max>settings.base?'La escala se amplió para mostrar el monto escrito. El monto disponible se confirma al evaluar la operación.':'La escala es de referencia, no un límite. Puedes escribir un monto mayor; el monto disponible se confirma al evaluar la operación.';}
 function render(){
  const principal=parse(amount.value),term=Number(days.value),validAmount=Number.isFinite(principal)&&principal>0&&principal<=999999999999.99,validDays=Number.isInteger(term)&&term>=1&&term<=365;
  amount.setAttribute('aria-invalid',String(!validAmount));days.setAttribute('aria-invalid',String(!validDays));
  if(validAmount)updateRangeScale(principal);
  error.hidden=validAmount&&validDays;result.hidden=!error.hidden;review.disabled=!error.hidden;
  if(!error.hidden){error.textContent=!validAmount?'Escribe el valor de tus facturas, mayor a cero y con hasta dos decimales.':'Indica entre 1 y 365 días para este ejemplo de calendario. El plazo disponible se confirma al revisar la operación.';return null;}
  const figures=window.CENTRALIA_SIMULATION.factoring(principal);
  root.querySelector('#factoring-inline-advance').textContent=format(figures.advance);
  root.querySelector('#factoring-inline-retained').textContent=format(figures.retained);
  root.querySelector('#factoring-inline-invoices').textContent=format(principal);
  root.querySelector('#factoring-inline-horizon').textContent='Cobro previsto en '+term+' '+(term===1?'día':'días');
  range.value=String(Math.min(principal,Number(range.max)));
  range.setAttribute('aria-valuetext',format(Number(range.value)));
  return {amount:principal,currency:currency.value,days:term};
 }
 amount.addEventListener('input',()=>{hasChosenScenario=true;render();});days.addEventListener('input',()=>{hasChosenScenario=true;render();});
 amount.addEventListener('blur',()=>{const n=parse(amount.value);if(Number.isFinite(n)&&n>0)amount.value=new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(n);render();});
 range.addEventListener('input',()=>{hasChosenScenario=true;amount.value=new Intl.NumberFormat('en-US').format(Number(range.value));render();});
 currency.addEventListener('change',()=>{hasChosenScenario=true;drafts[activeCurrency]=amount.value;activeCurrency=currency.value;amount.value=drafts[activeCurrency];root.querySelector('#factoring-inline-currency-label').textContent=activeCurrency;render();});
 root.querySelector('form').addEventListener('submit',event=>{event.preventDefault();const scenario=render();if(!scenario){(amount.getAttribute('aria-invalid')==='true'?amount:days).focus();return;}hasChosenScenario=true;document.dispatchEvent(new CustomEvent('centralia:factoring-review',{detail:{...scenario,opener:review}}));});
 const consult=button=>{const scenario=hasChosenScenario?render():null;document.dispatchEvent(new CustomEvent(scenario?'centralia:factoring-review':'centralia:product-inquiry',{detail:scenario?{...scenario,opener:button}:{product:'factoring',opener:button}}));};
 document.querySelectorAll('[data-review-factoring]').forEach(button=>button.addEventListener('click',()=>consult(button)));
 document.addEventListener('centralia:consult-product',event=>{if(event.detail?.product==='factoring')consult(event.detail.opener);});
 if(document.body.classList.contains('factoring-first-preview')&&typeof IntersectionObserver==='function')new IntersectionObserver(entries=>{document.body.classList.toggle('factoring-calculator-in-view',entries[0].isIntersecting);}).observe(root);
 render();
})();
