export function at(vec: Float64Array, index: number): number {
  const value = vec[index];
  if (value === undefined) throw new Error('vector index');
  return value;
}

export function matrixAt(matrix: Float64Array, size: number, row: number, col: number): number {
  return at(matrix, row * size + col);
}

export function setMatrix(matrix: Float64Array, size: number, row: number, col: number, value: number): void {
  matrix[row * size + col] = value;
}

export function multiply(matrix: Float64Array, size: number, vec: Float64Array): Float64Array {
  const out = new Float64Array(size);
  for (let row = 0; row < size; row += 1) {
    let sum = 0;
    for (let col = 0; col < size; col += 1) sum += matrixAt(matrix, size, row, col) * at(vec, col);
    out[row] = sum;
  }
  return out;
}

export function dot(a: Float64Array, b: Float64Array, size: number): number {
  let sum = 0;
  for (let i = 0; i < size; i += 1) sum += at(a, i) * at(b, i);
  return sum;
}

export function addScaled(target: Float64Array, source: Float64Array, scale: number, size: number): void {
  for (let i = 0; i < size; i += 1) target[i] = at(target, i) + at(source, i) * scale;
}

export function column(matrix: Float64Array, size: number, col: number): Float64Array {
  const out = new Float64Array(size);
  for (let row = 0; row < size; row += 1) out[row] = matrixAt(matrix, size, row, col);
  return out;
}

function gaussJordan(
  matrix: Float64Array,
  rhs: Float64Array,
  size: number,
  rightWidth: number,
  message: string,
): Float64Array {
  const width = size + rightWidth;
  const work = new Float64Array(size * width);
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) work[row * width + col] = matrixAt(matrix, size, row, col);
    for (let col = 0; col < rightWidth; col += 1) work[row * width + size + col] = at(rhs, row * rightWidth + col);
  }
  for (let col = 0; col < size; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < size; row += 1) {
      if (Math.abs(at(work, row * width + col)) > Math.abs(at(work, pivot * width + col))) pivot = row;
    }
    if (Math.abs(at(work, pivot * width + col)) < 1e-12) throw new Error(message);
    if (pivot !== col) {
      for (let c = 0; c < width; c += 1) {
        const temp = at(work, col * width + c);
        work[col * width + c] = at(work, pivot * width + c);
        work[pivot * width + c] = temp;
      }
    }
    const divisor = at(work, col * width + col);
    for (let c = col; c < width; c += 1) work[col * width + c] = at(work, col * width + c) / divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === col) continue;
      const factor = at(work, row * width + col);
      if (factor === 0) continue;
      for (let c = col; c < width; c += 1) {
        work[row * width + c] = at(work, row * width + c) - factor * at(work, col * width + c);
      }
    }
  }
  return work;
}

export function solveLinear(matrix: Float64Array, rhs: Float64Array, size: number): Float64Array {
  const work = gaussJordan(matrix, rhs, size, 1, 'singular constraint matrix');
  const width = size + 1;
  const out = new Float64Array(size);
  for (let row = 0; row < size; row += 1) out[row] = at(work, row * width + size);
  return out;
}

export function invertMatrix(matrix: Float64Array, size: number): Float64Array {
  const identity = new Float64Array(size * size);
  for (let i = 0; i < size; i += 1) identity[i * size + i] = 1;
  const work = gaussJordan(matrix, identity, size, size, 'singular mass matrix');
  const width = size * 2;
  const out = new Float64Array(size * size);
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) out[row * size + col] = at(work, row * width + size + col);
  }
  return out;
}
