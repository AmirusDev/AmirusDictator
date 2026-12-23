/* Shows frame.html from "another site": the same test server under its other name (localhost instead of 127.0.0.1). */
document.getElementById('other').src = location.protocol + '//localhost:' + location.port + '/frame.html';
