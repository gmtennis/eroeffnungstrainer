/* Bretter und Figuren von Lichess (2D und 3D) für die Trainer-Seite und die lokale HTML-Version.
   Bilder in lib/lichess-stile/ aus github.com/lichess-org/lila, Namen und Farben wie dort. */
(function () {
  const DIR = new URL('lib/lichess-stile/', document.currentScript.src).href;
  // Name: [Datei, Randbeschriftung auf dunklen Feldern, auf hellen Feldern]
  const BOARDS = {
    'brown': ['brown.png', '#f0d9b5', '#946f51'], 'wood': ['wood.jpg', '#d8a45b', '#9b4d0f'], 'wood2': ['wood2.jpg', '#a38b5d', '#6c5017'],
    'wood3': ['wood3.jpg', '#d0ceca', '#755839'], 'wood4': ['wood4.jpg', '#caaf7d', '#7b5330'], 'maple': ['maple.jpg', '#e8ceab', '#bc7944'],
    'maple2': ['maple2.jpg', '#e2c89f', '#963'], 'horsey': ['horsey.jpg', '#f0d9b5', '#946f51'], 'leather': ['leather.jpg', '#d1d1c9', '#c28e16'],
    'blue': ['blue.png', '#dee3e6', '#788a94'], 'blue2': ['blue2.jpg', '#97b2c7', '#546f82'], 'blue3': ['blue3.jpg', '#d9e0e6', '#315991'],
    'canvas': ['canvas2.jpg', '#d7daeb', '#547388'], 'blue-marble': ['blue-marble.jpg', '#eae6dd', '#7c7f87'], 'ic': ['ic.png', '#ececec', '#c1c18e'],
    'green': ['green.png', '#ffd', '#6d8753'], 'marble': ['marble.jpg', '#93ab91', '#4f644e'], 'green-plastic': ['green-plastic.png', '#f2f9bb', '#59935d'],
    'olive': ['olive.jpg', '#b8b19f', '#6d6655'], 'grey': ['grey.jpg', '#b8b8b8', '#7d7d7d'], 'metal': ['metal.jpg', '#c9c9c9', '#727272'],
    'newspaper': ['newspaper.svg', '#fff', '#8d8d8d'], 'chessboart': ['chessboart.svg', '#dfe5e8', '#7d94a3'], 'purple': ['purple.png', '#9f90b0', '#7d4a8d'],
    'purple-diag': ['purple-diag.png', '#e5daf0', '#957ab0'], 'pink': ['pink-pyramid.png', '#e8e9b7', '#ed7272'],
  };
  const PIECES = ['cburnett', 'merida', 'alpha', 'pirouetti', 'chessnut', 'chess7', 'reillycraig', 'companion', 'riohacha', 'kosal', 'leipzig', 'fantasy',
    'spatial', 'celtic', 'california', 'caliente', 'pixel', 'firi', 'rhosgfx', 'maestro', 'fresca', 'cardinal', 'gioco', 'tatiana', 'staunty', 'cooke',
    'monarchy', 'papercut', 'minimal-warmth', 'governor', 'dubrovny', 'shahi-ivory-brown', 'icpieces', 'mpchess', 'kiwen-suwi', 'totoy', 'chessboart',
    'horsey', 'anarcandy', 'xkcd', 'shapes', 'letter', 'disguised'];
  const BOARDS3D = {
    'Woodi': ['#80713c', '#62521a'], 'Black-White-Aluminium': ['#d9ded9', '#4c4e4d'], 'Brushed-Aluminium': ['#5c5e63', '#46494f'], 'China-Blue': ['#e7e8cc', '#3c00ba'],
    'China-Green': ['#e7e8cc', '#48b064'], 'China-Grey': ['#e4e4ca', '#6a6b68'], 'China-Scarlet': ['#e7e8cc', '#ac161d'], 'China-Yellow': ['#e7e8cc', '#c8dd1c'],
    'Classic-Blue': ['#7193df', '#5178a7'], 'Gold-Silver': ['#c0c3c8', '#514d1d'], 'Green-Glass': ['#f7fafa', '#a1ffb4'], 'Light-Wood': ['#dacc9f', '#ac7231'],
    'Power-Coated': ['#d5dad4', '#939697'], 'Purple-Black': ['#bd00ac', '#3e4042'], 'Rosewood': ['#fae7df', '#d68170'], 'Wood-Glass': ['#dbdae7', '#e4c384'],
    'Marble': ['#5a9475', '#265e41'], 'Wax': ['#dbba8e', '#d25563'], 'Jade': ['#9b9591', '#134e35'],
  };
  const PIECES3D = ['Basic', 'Wood', 'Metal', 'RedVBlue', 'ModernJade', 'ModernWood', 'Glass', 'Trimmed', 'Experimental', 'Staunton', 'CubesAndPi'];
  const ROLES = { pawn: 'P', knight: 'N', bishop: 'B', rook: 'R', queen: 'Q', king: 'K' };
  const cap = s => s[0].toUpperCase() + s.slice(1);

  const img = f => `background-image:url("${DIR}${f}")`;
  const pieceFile = (set, color, role) => `piece/${set}/${color[0]}${ROLES[role]}.${set === 'monarchy' ? 'webp' : 'svg'}`;
  const piece3dFile = (set, color, role) => `piece3d/${set}/${cap(color)}-${cap(role)}.webp`;
  const boardThumb = b => BOARDS[b][0].endsWith('.svg') ? 'board/' + BOARDS[b][0] : 'board/' + BOARDS[b][0].replace(/\.(\w+)$/, '.thumbnail.$1');
  const eachPiece = fn => ['white', 'black'].flatMap(c => Object.keys(ROLES).map(r => fn(c, r))).join('\n');
  // Selektoren wie in chessground.brown.css, damit die Farben dort überschrieben werden
  const coordCss = (onDark, onLight) => `.cg-wrap coords:nth-child(odd) coord:nth-child(even),.cg-wrap coords.squares:nth-child(even) coord:nth-child(odd),.cg-wrap.orientation-black coords.files:nth-child(even) coord:nth-child(odd),.cg-wrap coords.files:nth-child(even) coord:nth-child(even){color:${onLight}}
    .cg-wrap coords:nth-child(odd) coord:nth-child(odd),.cg-wrap coords.squares:nth-child(even) coord:nth-child(even),.cg-wrap.orientation-black coords.files:nth-child(even) coord:nth-child(even),.cg-wrap coords.files:nth-child(even) coord:nth-child(odd){color:${onDark}}`;

  function css2d(board, pieces) {
    const [file, onDark, onLight] = BOARDS[board];
    let css = `cg-board{${img('board/' + file)}}\n` + coordCss(onDark, onLight) + eachPiece((c, r) => `.cg-wrap piece.${r}.${c}{${img(pieceFile(pieces, c, r))}}`);
    if (['green', 'green-plastic', 'marble'].includes(board)) css += 'cg-board square.last-move{background-color:rgb(0 155 199 / .41)}';
    if (board === 'horsey') css += `cg-board square.last-move:not(.move-dest){background:url("${DIR}board/horsey.last-move.png") 0 0/cover}
      cg-board square.selected{background:url("${DIR}board/horsey.selected.png") 0 0/cover}
      cg-board square.move-dest:hover{background:url("${DIR}board/horsey.move-dest.png") 0 0/cover}`;
    return css;
  }
  // Maße aus ui/lib/css/theme/board/_board-3d.scss; oben Platz für die überstehenden Figuren der letzten Reihe
  function css3d(board, pieces) {
    return `#boardwrap{padding-top:5%}
      #board,#promo{aspect-ratio:512/464.5}#board{margin-bottom:3%}#promo{margin-top:5%}
      cg-board{background:none}
      cg-board::before{content:"";position:absolute;left:0;top:-.7307%;width:100%;height:103.2%;background-size:cover;${img(`board3d/${board}.webp`)}}
      #board piece{width:16.741%;height:23.563%;left:-1.85%;top:-9.1%}
      #promo .pp piece{background-size:contain;background-position:center;background-repeat:no-repeat}
      ${coordCss(...BOARDS3D[board])}
      ${eachPiece((c, r) => `.cg-wrap piece.${r}.${c}{${img(piece3dFile(pieces, c, r))}}`)}
      ${pieces === 'Staunton' ? '' : ['knight', 'bishop'].map(r => ['white', 'black'].map(c => `.cg-wrap.orientation-${c === 'white' ? 'black' : 'white'} piece.${r}.${c}{${img(piece3dFile(pieces, c, r + '-Flipped'))}}`).join('')).join('')}`;
  }

  globalThis.mountStyles = function (root, { settings, save, cg }) {
    const sheet = document.head.appendChild(document.createElement('style'));
    // gespeicherte Auswahl, unbekannte Namen fallen auf den Standard zurück
    const current = () => {
      const s = settings();
      return { is3d: !!s.board3dOn,
        board: s.board in BOARDS ? s.board : 'brown', pieces: PIECES.includes(s.pieces) ? s.pieces : 'cburnett',
        board3d: s.board3d in BOARDS3D ? s.board3d : 'Woodi', pieces3d: PIECES3D.includes(s.pieces3d) ? s.pieces3d : 'Basic' };
    };
    let applied = '';
    function apply() {
      const c = current(); const key = JSON.stringify(c);
      if (key === applied) return;
      applied = key;
      sheet.textContent = c.is3d ? css3d(c.board3d, c.pieces3d) : css2d(c.board, c.pieces);
      cg.set({ addPieceZIndex: c.is3d }); // vordere 3D-Figuren verdecken hintere
      cg.redrawAll();
      render();
    }
    function render() {
      const c = current();
      const grid = (key, names, active, thumb, size) => `<div style="display:flex;flex-wrap:wrap;gap:4px;max-height:220px;overflow:auto">${names.map(n =>
        `<button data-set="${key}" data-value="${n}" title="${n}" aria-pressed="${n === active}" style="width:${size[0]}px;height:${size[1]}px;padding:0;background:var(--panel2) center/${size[2]} no-repeat;${img(thumb(n)).replace(/"/g, "'")};${n === active ? 'outline:3px solid var(--accent);outline-offset:-3px' : ''}"></button>`).join('')}</div>`;
      root.innerHTML = `<div class="row">${[[false, '2D'], [true, '3D']].map(([v, l]) => `<button class="small ${v === c.is3d ? 'primary' : ''}" data-3d="${v ? 1 : ''}" aria-pressed="${v === c.is3d}">${l}</button>`).join('')}</div>` + (c.is3d
        ? `<label>Brett: ${c.board3d}</label>${grid('board3d', Object.keys(BOARDS3D), c.board3d, n => `board3d/${n}.thumbnail.webp`, [64, 48, 'cover'])}
           <label>Figuren: ${c.pieces3d}</label>${grid('pieces3d', PIECES3D, c.pieces3d, n => piece3dFile(n, 'white', 'knight'), [48, 64, 'contain'])}`
        : `<label>Brett: ${c.board}</label>${grid('board', Object.keys(BOARDS), c.board, boardThumb, [64, 32, 'cover'])}
           <label>Figuren: ${c.pieces}</label>${grid('pieces', PIECES, c.pieces, n => pieceFile(n, 'white', 'knight'), [48, 48, 'contain'])}`);
    }
    root.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      const scroll = [...root.querySelectorAll('div')].map(d => d.scrollTop);
      if (b.dataset.set) settings()[b.dataset.set] = b.dataset.value; else settings().board3dOn = !!b.dataset['3d'];
      save(); apply();
      if (b.dataset.set) root.querySelectorAll('div').forEach((d, i) => { d.scrollTop = scroll[i]; });
    };
    apply();
    return { apply };
  };
})();
