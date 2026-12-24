// В сохранённых сообщениях и HTML из буфера иногда встречаются li без списка.
export const restoreMessageLists = (root: ParentNode): void => {
  const restored = new Set<Node>();
  for (const item of root.querySelectorAll('li')) {
    if (item.parentElement?.matches('ul, ol')) continue;
    let previous = item.previousSibling;
    while (
      previous &&
      previous.nodeType !== Node.ELEMENT_NODE &&
      !previous.textContent?.trim()
    ) {
      previous = previous.previousSibling;
    }
    if (previous && restored.has(previous)) {
      previous.appendChild(item);
    } else {
      const list = document.createElement('ul');
      item.before(list);
      list.append(item);
      restored.add(list);
    }
  }
};
