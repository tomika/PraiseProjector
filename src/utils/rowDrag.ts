/** A row of a list being reordered: its place in the list's own coordinates, without any animation. */
export interface RowBox {
  top: number;
  height: number;
}

/**
 * Where a dragged row belongs among the others (counted without it): it passes a neighbour when its
 * edge reaches the neighbour's middle. `place` is where it stands now, and the boxes are those of the
 * list with the row there. Compared by its edges, not by its middle, a row takes the same way back,
 * whatever the heights of the two are.
 */
export function draggedRowPlace(others: readonly RowBox[], place: number, { top, height }: RowBox): number {
  const middle = (row: RowBox) => row.top + row.height / 2;
  let to = place;
  while (to > 0 && top < middle(others[to - 1])) to--;
  if (to < place) return to;
  while (to < others.length && top + height > middle(others[to])) to++;
  return to;
}
