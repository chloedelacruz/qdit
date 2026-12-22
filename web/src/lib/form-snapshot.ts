/**
 * What a form holds, as a string to compare later. Empty fields are left out,
 * so swapping one empty field for another does not read as something typed.
 */
export function formSnapshot(data: FormData): string {
  return JSON.stringify(
    [...data]
      .map(([name, value]) => [name, typeof value === "string" ? value : value.name])
      .filter(([, value]) => value !== ""),
  );
}
