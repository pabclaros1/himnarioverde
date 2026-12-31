// Dice si la persona tiene su sesión abierta en el Himnario (la misma sesión
// de la página de los himnos). Si algo falla, la compra sigue igual: recibe
// un código y lo activa después.
// Los datos de abajo no son secretos: identifican el proyecto de Firebase.
(function () {
  var VERSION = '12.19.0';
  var BASE = 'https://www.gstatic.com/firebasejs/' + VERSION + '/';
  var DATOS = {
    apiKey: 'AIzaSyDU5bxyAXbSFQpbGlImkLlbAwqx5Pp7-Ms',
    appId: '1:855613404158:web:2547d2a2cb128c637a46af',
    messagingSenderId: '855613404158',
    projectId: 'himnario-verde-6a588',
    authDomain: 'himnario-verde-6a588.firebaseapp.com'
  };
  var buscar = Promise.all([import(BASE + 'firebase-app.js'), import(BASE + 'firebase-auth.js')])
    .then(function (m) {
      var auth = m[1].getAuth(m[0].initializeApp(DATOS));
      return auth.authStateReady().then(function () {
        var u = auth.currentUser;
        return u && {
          correo: u.email || '',
          nombre: (u.displayName || '').trim().split(/\s+/)[0],
          permiso: function () { return u.getIdToken(); }
        };
      });
    })
    .catch(function () { return null; });
  var espera = new Promise(function (listo) { setTimeout(function () { listo(null); }, 8000); });
  // { correo, nombre, permiso() } o null.
  window.hvCuenta = Promise.race([buscar, espera]);
})();
