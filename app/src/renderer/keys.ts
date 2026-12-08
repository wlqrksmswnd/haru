// The integration key window: pick an integration, type the key, save or remove it.
// Key values go to the main process and are never shown again; only "저장됨" is.
const who = document.getElementById('who') as HTMLSelectElement
const key = document.getElementById('key') as HTMLInputElement
const state = document.getElementById('state') as HTMLSpanElement
const msg = document.getElementById('msg') as HTMLDivElement
const save = document.getElementById('save') as HTMLButtonElement
const remove = document.getElementById('remove') as HTMLButtonElement

let items: { name: string; label: string; hasKey: boolean }[] = []

function say(text: string, error = false): void {
  msg.textContent = text
  msg.className = error ? 'error' : ''
}

function showState(): void {
  const cur = items.find((i) => i.name === who.value)
  state.textContent = cur ? (cur.hasKey ? '(저장됨)' : '(없음)') : ''
  remove.disabled = !cur?.hasKey
  save.disabled = !cur
}

async function reload(): Promise<void> {
  const keep = who.value
  items = await window.haru.keys.list()
  who.replaceChildren(
    ...items.map((i) => {
      const o = document.createElement('option')
      o.value = i.name
      o.textContent = i.label
      return o
    })
  )
  if (items.some((i) => i.name === keep)) who.value = keep
  if (items.length === 0) say('키를 쓰는 연동이 없어요')
  showState()
}

async function run(job: Promise<{ ok: true } | { ok: false; error: string }>, done: string): Promise<void> {
  const r = await job
  if (r.ok) {
    key.value = ''
    say(done)
  } else {
    say(r.error, true)
  }
  await reload()
}

who.addEventListener('change', () => {
  key.value = ''
  say('')
  showState()
})
save.addEventListener('click', () => {
  if (key.value.trim() === '') return say('키를 적어 주세요', true)
  void run(window.haru.keys.set(who.value, key.value), '저장했어요. 연동을 다시 켜요')
})
remove.addEventListener('click', () => void run(window.haru.keys.remove(who.value), '지웠어요'))
key.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') save.click()
})

void reload()
