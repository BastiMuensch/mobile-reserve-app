/** „1 Tag“, „3 Tage“ statt „3 Tag(e)“. */
export function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
