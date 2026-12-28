/* Browser check. Plain old JavaScript on purpose: it must run in browsers that cannot run the game. */
(function () {
  var go, hard = [], soft = [], gl = null;
  function $(id) { return document.getElementById(id); }
  try {
    var c = document.createElement('canvas');
    gl = c.getContext('webgl2');
    if (gl) {
      var e = gl.getExtension('WEBGL_debug_renderer_info');
      window.rcsGpu = String(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      var x = gl.getExtension('WEBGL_lose_context');
      if (x) x.loseContext();
    }
  } catch (err) { gl = null; }
  if (!gl) hard.push('3D graphics (WebGL 2) are not available. Turn on hardware acceleration in the browser settings and update the graphics driver.');
  if (typeof Promise === 'undefined' || !window.fetch || !window.DecompressionStream || !window.createImageBitmap || !window.ReadableStream) hard.push('This browser version is too old.');
  if (!(window.AudioContext || window.webkitAudioContext)) soft.push('Sound is not supported.');
  var fine = !window.matchMedia || matchMedia('(any-pointer: fine)').matches;
  if (!document.documentElement.requestPointerLock || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || !fine) soft.push('The game needs a keyboard and a mouse. Please open this page on a desktop or laptop computer.');
  if (/swiftshader|llvmpipe|software|basic render/i.test(window.rcsGpu || '')) soft.push('Graphics are running without your graphics card, so the game will be very slow. Turn on hardware acceleration in the browser settings.');

  if (typeof Promise !== 'undefined') window.rcsGate = new Promise(function (r) { go = r; });
  if (!hard.length && !soft.length) { go(); return; }
  var list = hard.length ? hard : soft, box = $('compat');
  $('cp-title').textContent = hard.length ? 'This browser cannot run the game' : 'Before you start';
  $('cp-text').textContent = hard.length ? 'Please use a current version of Chrome, Edge, Firefox or Safari on a desktop computer.' : 'The game may not work well on this device:';
  for (var i = 0; i < list.length; i++) { var li = document.createElement('li'); li.textContent = list[i]; $('cp-list').appendChild(li); }
  box.hidden = false;
  if (!hard.length) {
    $('cp-go').hidden = false;
    $('cp-go').onclick = function () { box.hidden = true; go(); };
    $('cp-go').focus();
  }
})();
