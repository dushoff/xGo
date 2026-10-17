// xGo: Go phase followed by a Hex-connection phase on the same board.
// Board uses square-grid coordinates (x = column 0..size-1, y = row 0..size-1).
// Go phase uses ordinary 4-neighbor adjacency for capture/liberties.
// Hex phase uses 6-neighbor adjacency (orthogonal + one diagonal) so the
// square grid behaves like a real Hex board.

const EMPTY = 0, BLACK = 1, WHITE = 2;

const GO_NEIGHBORS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const HEX_NEIGHBORS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];

// Standard Go-style coordinates: columns A.. (skipping I), rows counted
// from the bottom. 25 letters covers the max board size (25).
const COL_LETTERS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';

function coordLabel(x, y) {
  return COL_LETTERS[x] + (size - y);
}

function parseCoord(label) {
  const x = COL_LETTERS.indexOf(label[0].toUpperCase());
  const row = parseInt(label.slice(1), 10);
  if (x < 0 || isNaN(row)) throw new Error(`Bad coordinate: ${label}`);
  const y = size - row;
  if (!inBounds(x, y)) throw new Error(`Coordinate out of bounds: ${label}`);
  return [x, y];
}

const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const sizeInput = document.getElementById('size');
const newGameBtn = document.getElementById('newGame');
const passBtn = document.getElementById('pass');
const swapBtn = document.getElementById('swap');
const undoBtn = document.getElementById('undo');
const saveBtn = document.getElementById('save');
const loadBtn = document.getElementById('load');
const loadFileInput = document.getElementById('loadFile');
const historyListEl = document.getElementById('historyList');

const MARGIN = 30;

let size, board, phase, currentColor, koPoint, passCount, goMoveCount;
let swapAvailable, playerOf, winner, lastMove, history, stateStack;

function other(color) {
  return color === BLACK ? WHITE : BLACK;
}

function inBounds(x, y) {
  return x >= 0 && x < size && y >= 0 && y < size;
}

function key(x, y) {
  return x + ',' + y;
}

function getGroup(x, y, color, neighbors) {
  const group = [];
  const seen = new Set([key(x, y)]);
  const stack = [[x, y]];
  while (stack.length) {
    const [cx, cy] = stack.pop();
    group.push([cx, cy]);
    for (const [dx, dy] of neighbors) {
      const nx = cx + dx, ny = cy + dy;
      if (!inBounds(nx, ny) || seen.has(key(nx, ny))) continue;
      if (board[nx][ny] === color) {
        seen.add(key(nx, ny));
        stack.push([nx, ny]);
      }
    }
  }
  return group;
}

function liberties(group) {
  const libs = new Set();
  for (const [x, y] of group) {
    for (const [dx, dy] of GO_NEIGHBORS) {
      const nx = x + dx, ny = y + dy;
      if (inBounds(nx, ny) && board[nx][ny] === EMPTY) {
        libs.add(key(nx, ny));
      }
    }
  }
  return libs.size;
}

function initGame(n) {
  size = n;
  board = Array.from({ length: size }, () => Array(size).fill(EMPTY));
  phase = 'go';
  currentColor = BLACK;
  koPoint = null;
  passCount = 0;
  goMoveCount = 0;
  swapAvailable = false;
  playerOf = { [BLACK]: 'Player 1', [WHITE]: 'Player 2' };
  winner = null;
  lastMove = null;
  history = [];
  stateStack = [];
  updateHistoryUI();
  render();
}

function cloneBoard(b) {
  return b.map((col) => col.slice());
}

function snapshot() {
  return {
    board: cloneBoard(board),
    phase, currentColor,
    koPoint: koPoint ? { ...koPoint } : null,
    passCount, goMoveCount, swapAvailable,
    playerOf: { ...playerOf }, winner,
    lastMove: lastMove ? { ...lastMove } : null,
  };
}

function restore(s) {
  board = cloneBoard(s.board);
  phase = s.phase;
  currentColor = s.currentColor;
  koPoint = s.koPoint ? { ...s.koPoint } : null;
  passCount = s.passCount;
  goMoveCount = s.goMoveCount;
  swapAvailable = s.swapAvailable;
  playerOf = { ...s.playerOf };
  winner = s.winner;
  lastMove = s.lastMove ? { ...s.lastMove } : null;
}

function commit(snap, record) {
  stateStack.push(snap);
  record.number = history.length + 1;
  history.push(record);
  updateHistoryUI();
}

function undo() {
  if (!stateStack.length) return;
  restore(stateStack.pop());
  history.pop();
  updateHistoryUI();
  render();
}

function playGoMove(x, y) {
  if (phase !== 'go' || board[x][y] !== EMPTY) return;
  if (koPoint && koPoint.x === x && koPoint.y === y) return;

  const snap = snapshot();
  const moveColor = currentColor;
  board[x][y] = currentColor;
  const opp = other(currentColor);
  const captured = [];
  const visited = new Set();

  for (const [dx, dy] of GO_NEIGHBORS) {
    const nx = x + dx, ny = y + dy;
    if (!inBounds(nx, ny) || board[nx][ny] !== opp || visited.has(key(nx, ny))) continue;
    const group = getGroup(nx, ny, opp, GO_NEIGHBORS);
    group.forEach(([gx, gy]) => visited.add(key(gx, gy)));
    if (liberties(group) === 0) captured.push(...group);
  }

  for (const [cx, cy] of captured) board[cx][cy] = EMPTY;

  const ownGroup = getGroup(x, y, currentColor, GO_NEIGHBORS);
  if (liberties(ownGroup) === 0 && captured.length === 0) {
    // suicide — illegal, revert
    board[x][y] = EMPTY;
    return;
  }

  koPoint = null;
  if (captured.length === 1 && ownGroup.length === 1 && liberties(ownGroup) === 1) {
    koPoint = { x: captured[0][0], y: captured[0][1] };
  }

  passCount = 0;
  goMoveCount++;
  lastMove = { x, y };
  currentColor = other(currentColor);
  swapAvailable = (goMoveCount === 1 && currentColor === WHITE);
  commit(snap, { color: moveColor, action: 'move', x, y });
  render();
}

function pass() {
  if (phase !== 'go') return;
  const snap = snapshot();
  const moveColor = currentColor;
  passCount++;
  currentColor = other(currentColor);
  swapAvailable = false;
  if (passCount >= 2) {
    phase = 'hex';
    // A connection may already exist from the Go phase. Hex geometry
    // guarantees at most one color can be connected.
    for (const color of [BLACK, WHITE]) {
      if (checkHexWin(color)) {
        phase = 'over';
        winner = color;
      }
    }
  }
  commit(snap, { color: moveColor, action: 'pass' });
  render();
}

function swap() {
  if (!swapAvailable) return;
  const snap = snapshot();
  const moveColor = currentColor;
  // Swapping takes over the Black stone already on the board; it does not
  // place a new stone, so it's still White's turn next (now played by
  // whoever just took over White).
  playerOf = { [BLACK]: 'Player 2', [WHITE]: 'Player 1' };
  swapAvailable = false;
  commit(snap, { color: moveColor, action: 'swap' });
  render();
}

function checkHexWin(color) {
  const visited = new Set();
  const queue = [];
  if (color === BLACK) {
    for (let y = 0; y < size; y++) {
      if (board[0][y] === BLACK) { queue.push([0, y]); visited.add(key(0, y)); }
    }
  } else {
    for (let x = 0; x < size; x++) {
      if (board[x][0] === WHITE) { queue.push([x, 0]); visited.add(key(x, 0)); }
    }
  }

  while (queue.length) {
    const [cx, cy] = queue.shift();
    if (color === BLACK && cx === size - 1) return true;
    if (color === WHITE && cy === size - 1) return true;
    for (const [dx, dy] of HEX_NEIGHBORS) {
      const nx = cx + dx, ny = cy + dy;
      if (!inBounds(nx, ny) || visited.has(key(nx, ny))) continue;
      if (board[nx][ny] === color) {
        visited.add(key(nx, ny));
        queue.push([nx, ny]);
      }
    }
  }
  return false;
}

function playHexMove(x, y) {
  if (phase !== 'hex' || board[x][y] !== EMPTY) return;
  const snap = snapshot();
  const moveColor = currentColor;
  board[x][y] = currentColor;
  lastMove = { x, y };
  if (checkHexWin(currentColor)) {
    phase = 'over';
    winner = currentColor;
  } else {
    currentColor = other(currentColor);
  }
  commit(snap, { color: moveColor, action: 'move', x, y });
  render();
}

function cellSize() {
  return (canvas.width - 2 * MARGIN) / (size - 1);
}

function pixelOf(x, y) {
  const cs = cellSize();
  return [MARGIN + x * cs, MARGIN + y * cs];
}

function nearestPoint(px, py) {
  const cs = cellSize();
  const x = Math.round((px - MARGIN) / cs);
  const y = Math.round((py - MARGIN) / cs);
  if (!inBounds(x, y)) return null;
  const [ex, ey] = pixelOf(x, y);
  if (Math.hypot(px - ex, py - ey) > cs / 2) return null;
  return [x, y];
}

function render() {
  const cs = cellSize();
  const boardPx = (size - 1) * cs;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // orthogonal grid lines
  ctx.strokeStyle = '#333';
  ctx.lineWidth = 1;
  for (let i = 0; i < size; i++) {
    const [gx] = pixelOf(i, 0);
    const [, gy] = pixelOf(0, i);
    ctx.beginPath();
    ctx.moveTo(gx, MARGIN);
    ctx.lineTo(gx, MARGIN + boardPx);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(MARGIN, gy);
    ctx.lineTo(MARGIN + boardPx, gy);
    ctx.stroke();
  }

  // faint hex diagonals (the extra adjacency that makes this a Hex board)
  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) {
      const nx = x + 1, ny = y - 1;
      if (!inBounds(nx, ny)) continue;
      const [x1, y1] = pixelOf(x, y);
      const [x2, y2] = pixelOf(nx, ny);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  // edge markers: Black connects left-right, White connects top-bottom
  const pad = 8;
  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.beginPath();
  ctx.moveTo(MARGIN, MARGIN - pad); ctx.lineTo(MARGIN, MARGIN + boardPx + pad);
  ctx.moveTo(MARGIN + boardPx, MARGIN - pad); ctx.lineTo(MARGIN + boardPx, MARGIN + boardPx + pad);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.moveTo(MARGIN - pad, MARGIN); ctx.lineTo(MARGIN + boardPx + pad, MARGIN);
  ctx.moveTo(MARGIN - pad, MARGIN + boardPx); ctx.lineTo(MARGIN + boardPx + pad, MARGIN + boardPx);
  ctx.stroke();

  // stones
  const r = cs * 0.42;
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) {
      if (board[x][y] === EMPTY) continue;
      const [px, py] = pixelOf(x, y);
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = board[x][y] === BLACK ? '#111' : '#f5f5f5';
      ctx.fill();
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // last-move marker: a plus sign in the opposite color
  if (lastMove) {
    const [px, py] = pixelOf(lastMove.x, lastMove.y);
    const stoneColor = board[lastMove.x][lastMove.y];
    ctx.strokeStyle = stoneColor === BLACK ? '#f5f5f5' : '#111';
    ctx.lineWidth = 2;
    const m = r * 0.5;
    ctx.beginPath();
    ctx.moveTo(px - m, py); ctx.lineTo(px + m, py);
    ctx.moveTo(px, py - m); ctx.lineTo(px, py + m);
    ctx.stroke();
  }

  updateStatus();
  swapBtn.hidden = !swapAvailable;
  passBtn.hidden = phase !== 'go';
  undoBtn.disabled = stateStack.length === 0;
}

function updateHistoryUI() {
  historyListEl.innerHTML = '';
  for (const m of history) {
    const li = document.createElement('li');
    const colorChar = m.color === BLACK ? 'B' : 'W';
    if (m.action === 'pass') li.textContent = `${m.number}. ${colorChar} pass`;
    else if (m.action === 'swap') li.textContent = `${m.number}. ${colorChar} swap`;
    else li.textContent = `${m.number}. ${colorChar} ${coordLabel(m.x, m.y)}`;
    historyListEl.appendChild(li);
  }
  historyListEl.scrollTop = historyListEl.scrollHeight;
}

// --- save / load (plain-text, human-readable) ---
//
//   xGo 1
//   size 19
//   1 B Q16
//   2 W D4
//   3 W swap
//   4 B pass
//   5 W pass
//
// Each move line is "<number> <color> <coord|pass|swap>", using standard
// Go-style coordinates (column letter, row from the bottom). Phase
// transitions (Go -> Hex) aren't stored explicitly; replaying the moves
// through the normal game logic reproduces them (two passes in a row
// always ends the Go phase).

function serializeGame() {
  const lines = [`xGo 1`, `size ${size}`];
  for (const m of history) {
    const colorChar = m.color === BLACK ? 'B' : 'W';
    if (m.action === 'pass') lines.push(`${m.number} ${colorChar} pass`);
    else if (m.action === 'swap') lines.push(`${m.number} ${colorChar} swap`);
    else lines.push(`${m.number} ${colorChar} ${coordLabel(m.x, m.y)}`);
  }
  if (phase === 'over') {
    const colorName = winner === BLACK ? 'Black' : 'White';
    lines.push(`# ${playerOf[winner]} (${colorName}) wins by connection`);
  }
  return lines.join('\n') + '\n';
}

function parseGame(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (lines[0] !== 'xGo 1') throw new Error('Not an xGo save file (missing "xGo 1" header)');
  const sizeMatch = lines[1] && lines[1].match(/^size (\d+)$/);
  if (!sizeMatch) throw new Error('Missing "size N" line');
  const n = parseInt(sizeMatch[1], 10);
  const moves = [];
  for (let i = 2; i < lines.length; i++) {
    const parts = lines[i].split(/\s+/);
    if (parts.length < 3) continue;
    const color = parts[1].toUpperCase() === 'B' ? BLACK : WHITE;
    const token = parts[2];
    if (token === 'pass' || token === 'swap') moves.push({ color, action: token });
    else moves.push({ color, action: 'move', label: token });
  }
  return { size: n, moves };
}

function loadGame(text) {
  const parsed = parseGame(text);
  initGame(parsed.size);
  for (const m of parsed.moves) {
    if (m.color !== currentColor) {
      const expected = currentColor === BLACK ? 'B' : 'W';
      const got = m.color === BLACK ? 'B' : 'W';
      throw new Error(`Move out of sequence: expected ${expected}, file has ${got}`);
    }
    if (m.action === 'pass') { pass(); continue; }
    if (m.action === 'swap') {
      if (!swapAvailable) throw new Error('Swap is not legal at this point in the game');
      swap();
      continue;
    }
    if (phase === 'over') throw new Error('Game already finished — unexpected extra move');
    const [x, y] = parseCoord(m.label);
    if (phase === 'go') playGoMove(x, y);
    else playHexMove(x, y);
  }
}

function updateStatus() {
  if (phase === 'over') {
    const colorName = winner === BLACK ? 'Black' : 'White';
    statusEl.textContent = `${playerOf[winner]} (${colorName}) wins by connection!`;
    return;
  }
  const colorName = currentColor === BLACK ? 'Black' : 'White';
  const phaseName = phase === 'go' ? 'Go phase' : 'Hex phase';
  statusEl.textContent = `${phaseName} — ${playerOf[currentColor]}'s turn (${colorName})`;
}

canvas.addEventListener('click', (e) => {
  if (phase === 'over') return;
  const rect = canvas.getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  const pt = nearestPoint(px, py);
  if (!pt) return;
  const [x, y] = pt;
  if (phase === 'go') playGoMove(x, y);
  else if (phase === 'hex') playHexMove(x, y);
});

newGameBtn.addEventListener('click', () => {
  let n = parseInt(sizeInput.value, 10);
  if (isNaN(n)) n = 19;
  n = Math.max(5, Math.min(25, n));
  sizeInput.value = n;
  initGame(n);
});

passBtn.addEventListener('click', pass);
swapBtn.addEventListener('click', swap);
undoBtn.addEventListener('click', undo);

saveBtn.addEventListener('click', () => {
  const text = serializeGame();
  const blob = new Blob([text], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `xgo-${size}x${size}-${Date.now()}.txt`;
  a.click();
  URL.revokeObjectURL(url);
});

loadBtn.addEventListener('click', () => loadFileInput.click());
loadFileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      loadGame(reader.result);
    } catch (err) {
      alert('Failed to load game: ' + err.message + '\nBoard has been reset.');
      initGame(size || 19);
    }
  };
  reader.readAsText(file);
  loadFileInput.value = '';
});

initGame(19);
