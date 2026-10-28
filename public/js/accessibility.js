(()=>{
 'use strict';
 const root=document.documentElement;
 const sizeButtons=[...document.querySelectorAll('[data-text-size]')];
 const contrast=document.getElementById('highContrastToggle');
 const motion=document.getElementById('reducedMotionToggle');
 const key='wingo-display-preferences-v1';
 const defaults={textSize:'normal',highContrast:false,reducedMotion:false};
 let prefs={...defaults};
 try{const saved=JSON.parse(localStorage.getItem(key)||'{}');if(saved&&typeof saved==='object')prefs={...defaults,...saved};}catch{}
 function apply(){
  root.classList.remove('a11y-text-large','a11y-text-larger','a11y-high-contrast','a11y-reduced-motion');
  if(prefs.textSize==='large')root.classList.add('a11y-text-large');
  if(prefs.textSize==='larger')root.classList.add('a11y-text-larger');
  if(prefs.highContrast)root.classList.add('a11y-high-contrast');
  if(prefs.reducedMotion)root.classList.add('a11y-reduced-motion');
  sizeButtons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.textSize===prefs.textSize)));
  if(contrast)contrast.checked=!!prefs.highContrast;
  if(motion)motion.checked=!!prefs.reducedMotion;
 }
 function save(){try{localStorage.setItem(key,JSON.stringify(prefs));}catch{}apply();}
 sizeButtons.forEach(b=>b.addEventListener('click',()=>{prefs.textSize=b.dataset.textSize;save();}));
 contrast?.addEventListener('change',()=>{prefs.highContrast=contrast.checked;save();});
 motion?.addEventListener('change',()=>{prefs.reducedMotion=motion.checked;save();});
 apply();
})();
