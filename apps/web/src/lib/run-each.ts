/**
 * Applies a change to each item in turn. One failure does not stop the others;
 * it is returned with the reason.
 */
export async function runEach<Item>(
  items: readonly Item[],
  change: (item: Item) => Promise<unknown>,
) {
  const failed: Array<{ item: Item; message: string }> = [];
  for (const item of items) {
    try {
      await change(item);
    } catch (caught) {
      failed.push({
        item,
        message:
          caught instanceof Error && caught.message
            ? caught.message
            : 'The change was not saved.',
      });
    }
  }
  return { done: items.length - failed.length, failed };
}
