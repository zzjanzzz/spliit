const offline = self.SpliitOffline
const select = (id) => document.getElementById(id)
const query = new URLSearchParams(location.search)
const routeGroup =
  /^\/groups\/([\w-]{1,64})(?:\/expenses(?:\/create)?)?\/?$/.exec(
    location.pathname,
  )?.[1]
const requestedId = query.get('group') || routeGroup
const requestedGroup = /^[\w-]{1,64}$/.test(requestedId ?? '')
  ? requestedId
  : null
const selectedLanguage = query.get('lang')
if (selectedLanguage)
  localStorage.setItem('spliit-offline-language', selectedLanguage)
const language =
  selectedLanguage ||
  localStorage.getItem('spliit-offline-language') ||
  navigator.language
const german = language.toLowerCase().startsWith('de')

const translations = {
  title: 'Offline erfassen',
  description:
    'Speichere Ausgaben und Belegfotos auf diesem Gerät. Spliit überträgt sie, sobald du die App wieder online öffnest.',
  enableTitle: 'Diese Gruppe offline verfügbar machen',
  enableDescription:
    'Spliit speichert Gruppenname, Währung, Teilnehmer und die letzten Transaktionen in diesem Browser.',
  enable: 'Auf diesem Gerät aktivieren',
  emptyGroups:
    'Öffne eine Gruppe online und wähle „Offline erfassen“, um sie auf diesem Gerät verfügbar zu machen.',
  group: 'Gruppe',
  openGroup: 'Gruppe öffnen',
  refresh: 'Gruppendaten aktualisieren',
  forget: 'Vom Gerät entfernen',
  editing: 'Du bearbeitest einen Eintrag, der noch nicht übernommen wurde.',
  kind: 'Erfassung',
  expense: 'Ausgabe',
  receipt: 'Beleg zum Scannen',
  expenseTitle: 'Beschreibung',
  amount: 'Betrag',
  date: 'Datum',
  payer: 'Bezahlt von',
  splitMode: 'Aufteilung',
  even: 'Gleichmäßig',
  shares: 'Nach Anteilen',
  amounts: 'Nach Beträgen',
  percentages: 'Nach Prozenten',
  paidFor: 'Aufgeteilt auf',
  notes: 'Notizen',
  photo: 'Belegfoto',
  photoHint:
    'Der Scan erscheint nach dem Upload in der Belegwarteschlange der Gruppe.',
  removePhoto: 'Foto entfernen',
  save: 'Auf diesem Gerät speichern',
  cancelEdit: 'Bearbeitung abbrechen',
  outbox: 'Auf diesem Gerät gespeichert',
  historyTitle: 'Transaktionen',
  historyMore: 'Weitere anzeigen',
  clearHistory: 'Gespeicherte Transaktionen löschen',
}

const message = (en, de) => (german ? de : en)
const form = select('draft')
const kinds = select('kind')
const split = select('split')
const photoInput = select('photo')
const groupSelect = select('group')
const labels = Object.fromEntries(
  [...document.querySelectorAll('[data-label]')].map((element) => [
    element.dataset.label,
    element.textContent.trim(),
  ]),
)
const label = (name) => (german ? translations[name] : labels[name])

if (german) {
  document.documentElement.lang = 'de'
  document.title = 'Offline erfassen · Spliit'
  for (const element of document.querySelectorAll('[data-label]'))
    element.textContent = translations[element.dataset.label]
}

const theme = localStorage.getItem('theme')
const systemTheme = matchMedia('(prefers-color-scheme: dark)')
function applyTheme() {
  document.documentElement.dataset.theme =
    theme === 'light' || theme === 'dark'
      ? theme
      : systemTheme.matches
        ? 'dark'
        : 'light'
}
applyTheme()
systemTheme.addEventListener('change', applyTheme)

let group
let groups = []
let editing
let saving = false
let refreshing = false
const historyPageSize = 20
let shownTransactions = historyPageSize

function notice(text, error = false) {
  const element = select('notice')
  element.textContent = text
  element.hidden = !text
  element.toggleAttribute('data-error', error)
}

function connectionChanged() {
  const online = navigator.onLine
  select('connection').textContent = online ? 'Online' : 'Offline'
  select('refresh').disabled = !online || saving || refreshing
  select('enable').disabled = !online || refreshing
  select('open-group').hidden = !online
}

function sync() {
  if (navigator.onLine)
    navigator.serviceWorker?.controller?.postMessage('SYNC_OFFLINE_EXPENSES')
}

function refreshHistory() {
  if (group?.history && navigator.onLine)
    navigator.serviceWorker?.controller?.postMessage({
      type: 'REFRESH_OFFLINE_HISTORY',
      groupId: group.id,
    })
}

function option(text, value) {
  return new Option(text, value)
}

function populateGroups(preferred) {
  groupSelect.replaceChildren(...groups.map(({ id, name }) => option(name, id)))
  if (groups.some(({ id }) => id === preferred)) groupSelect.value = preferred
  selectGroup(groupSelect.value)
  select('enable-group').hidden =
    !requestedGroup || groups.some(({ id }) => id === requestedGroup)
  select('empty-groups').hidden =
    groups.length > 0 || !select('enable-group').hidden
}

function selectGroup(id) {
  group = groups.find((candidate) => candidate.id === id)
  select('capture').hidden = !group
  if (!group) return
  groupSelect.value = group.id
  select('open-group').href = `/groups/${encodeURIComponent(group.id)}/expenses`
  select('amount-label').textContent =
    `${label('amount')} (${group.currencyCode || group.currencySymbol})`
  shownTransactions = historyPageSize
  renderHistory()
  resetForm()
}

function renderHistory() {
  const history = group?.history
  const status = select('history-status')
  const list = select('history-list')
  const more = select('history-more')
  list.replaceChildren()
  more.hidden = true
  select('clear-history').hidden = !history
  if (!history) {
    status.textContent = group?.historyUnavailable
      ? message(
          'This group is no longer available.',
          'Diese Gruppe ist nicht mehr verfügbar.',
        )
      : message(
          'Update group data online to save recent transactions on this device.',
          'Aktualisiere die Gruppendaten online, um die letzten Transaktionen auf diesem Gerät zu speichern.',
        )
    return
  }
  const locale = german ? 'de-DE' : 'en-US'
  const synced = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(history.syncedAt)
  const {
    transactions,
    hasOlder,
    currencyCode,
    currencySymbol,
    decimalDigits,
  } = history
  status.textContent = message(
    `Last synced ${synced}`,
    `Zuletzt synchronisiert am ${synced}`,
  )
  if (!transactions.length) {
    status.textContent += message(
      ' · No transactions',
      ' · Keine Transaktionen',
    )
    return
  }
  if (hasOlder)
    status.textContent += message(
      ` · Latest ${transactions.length} transactions`,
      ` · Letzte ${transactions.length} Transaktionen`,
    )
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  })
  const amount = new Intl.NumberFormat(locale, {
    ...(currencyCode ? { style: 'currency', currency: currencyCode } : {}),
    minimumFractionDigits: decimalDigits,
    maximumFractionDigits: decimalDigits,
  })
  const rows = transactions.slice(0, shownTransactions).map((transaction) => {
    const row = document.createElement('li')
    const title = document.createElement('strong')
    title.textContent = transaction.title
    const value = document.createElement('span')
    const formatted = amount.format(transaction.amount / 10 ** decimalDigits)
    value.textContent = currencyCode
      ? formatted
      : `${formatted} ${currencySymbol}`
    const detail = document.createElement('p')
    const who = transaction.isReimbursement
      ? message('Received by', 'Erhalten von')
      : label('payer')
    detail.textContent = `${date.format(new Date(transaction.expenseDate))} · ${who} ${transaction.paidBy.name}`
    row.append(title, value, detail)
    return row
  })
  list.replaceChildren(...rows)
  more.hidden = shownTransactions >= transactions.length
}

function localDate() {
  const today = new Date()
  const date = new Date(today.getTime() - today.getTimezoneOffset() * 60_000)
  return date.toISOString().slice(0, 10)
}

function resetForm() {
  editing = undefined
  form.reset()
  form.elements.date.value = localDate()
  select('editing').hidden = true
  select('reset-edit').hidden = true
  kinds.querySelector('[value=receipt]').disabled = !group.receipts
  select('kind-label').hidden = !group.receipts
  const payer = select('payer')
  payer.replaceChildren(
    ...group.participants.map(({ id, name }) => option(name, id)),
  )
  const active = localStorage.getItem(`${group.id}-activeUser`)
  if (group.participants.some(({ id }) => id === active)) payer.value = active
  renderParticipants()
  updateKind()
}

function updateKind() {
  const receipt = kinds.value === 'receipt'
  select('expense-fields').hidden = receipt
  select('expense-fields').disabled = receipt
  select('photo-fields').hidden = !group.documents
  photoInput.disabled = !group.documents
  select('photo-hint').hidden = !receipt
  updatePhoto()
}

function renderParticipants(saved) {
  const rows = group.participants.map(({ id, name }) => {
    const row = document.createElement('div')
    row.className = 'participant'
    const participant = document.createElement('label')
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.value = id
    checkbox.checked = !saved || saved.has(id)
    participant.append(checkbox, document.createTextNode(name))
    const amount = document.createElement('input')
    amount.inputMode = 'decimal'
    amount.maxLength = 24
    row.append(participant, amount)
    checkbox.addEventListener('change', () => {
      amount.disabled = !checkbox.checked
    })
    return row
  })
  select('participants').replaceChildren(...rows)
  updateSplit()
  if (saved) {
    for (const row of rows) {
      const [checkbox, value] = row.querySelectorAll('input')
      const shares = saved.get(checkbox.value)
      if (shares) value.value = shares / 10 ** splitDigits()
    }
  }
}

function updateSplit() {
  const splitLabel = {
    BY_SHARES: 'shares',
    BY_AMOUNT: 'amounts',
    BY_PERCENTAGE: 'percentages',
  }[split.value]
  for (const row of select('participants').children) {
    const [checkbox, value] = row.querySelectorAll('input')
    value.hidden = !splitLabel
    value.disabled = !checkbox.checked
    value.value = split.value === 'BY_SHARES' ? '1' : ''
    if (splitLabel)
      value.setAttribute(
        'aria-label',
        `${label(splitLabel)} · ${row.querySelector('label').textContent}`,
      )
  }
}

function splitDigits() {
  return split.value === 'BY_AMOUNT' ? group.decimalDigits : 2
}

function toUnits(input, decimals) {
  const [whole, fraction = ''] = input.trim().replace(',', '.').split('.')
  if (!/^\d+$/.test(whole) && !(whole === '' && fraction.length)) return null
  if (
    !/^\d*$/.test(fraction) ||
    fraction.length > decimals ||
    (input.match(/[.,]/g)?.length ?? 0) > 1
  )
    return null
  const value =
    Number(whole) * 10 ** decimals + Number(fraction.padEnd(decimals, '0'))
  return Number.isSafeInteger(value) && value > 0 && value <= 1_000_000_000
    ? value
    : null
}

function expenseDetails() {
  const amount = toUnits(form.elements.amount.value, group.decimalDigits)
  if (amount === null)
    throw new Error(
      message(
        'Enter a valid amount in the group currency.',
        'Gib einen gültigen Betrag in der Gruppenwährung ein.',
      ),
    )
  const title = form.elements.title.value.trim()
  if (title.length < 2)
    throw new Error(
      message(
        'Enter a description with at least two characters.',
        'Gib eine Beschreibung mit mindestens zwei Zeichen ein.',
      ),
    )
  const paidFor = []
  for (const row of select('participants').children) {
    const [checkbox, value] = row.querySelectorAll('input')
    if (!checkbox.checked) continue
    const shares =
      split.value === 'EVENLY' ? 100 : toUnits(value.value, splitDigits())
    if (shares === null)
      throw new Error(
        message(
          'Enter a valid share for each selected participant.',
          'Gib für jede ausgewählte Person einen gültigen Anteil ein.',
        ),
      )
    paidFor.push({ participant: checkbox.value, shares })
  }
  if (!paidFor.length)
    throw new Error(
      message(
        'Select at least one participant.',
        'Wähle mindestens eine Person aus.',
      ),
    )
  const total = paidFor.reduce((sum, { shares }) => sum + shares, 0)
  if (split.value === 'BY_AMOUNT' && amount !== total)
    throw new Error(
      message(
        'The amounts must add up to the expense total.',
        'Die einzelnen Beträge müssen zusammen den Gesamtbetrag ergeben.',
      ),
    )
  if (split.value === 'BY_PERCENTAGE' && total !== 10_000)
    throw new Error(
      message(
        'The percentages must add up to 100%.',
        'Die Anteile müssen zusammen 100 % ergeben.',
      ),
    )
  return {
    title,
    date: form.elements.date.value,
    amount,
    currencyCode: group.currencyCode,
    currencySymbol: group.currencySymbol,
    decimalDigits: group.decimalDigits,
    paidBy: select('payer').value,
    paidFor,
    splitMode: split.value,
    notes: form.elements.notes.value,
  }
}

async function preparePhoto(file, maxSide, maxBytes) {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = Math.min(
      1,
      maxSide / Math.max(image.naturalWidth, image.naturalHeight),
    )
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.92, 0.8]) {
      const photo = await new Promise((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality),
      )
      if (photo?.type === 'image/jpeg' && photo.size <= maxBytes) return photo
    }
    throw new Error('Unsupported image')
  } finally {
    URL.revokeObjectURL(url)
  }
}

function updatePhoto() {
  select('current-photo').hidden = !editing?.photo || !!photoInput.files.length
  select('current-photo').textContent = message(
    'Saved photo will be kept.',
    'Das gespeicherte Foto wird übernommen.',
  )
  select('remove-photo').hidden = !editing?.photo && !photoInput.files.length
}

async function save(event) {
  event.preventDefault()
  if (saving || refreshing || !group) return
  saving = true
  form.setAttribute('aria-busy', 'true')
  select('save').disabled = true
  groupSelect.disabled = true
  select('refresh').disabled = true
  select('forget').disabled = true
  try {
    const kind = kinds.value
    const expense = kind === 'expense' ? expenseDetails() : undefined
    let photo = group.documents ? editing?.photo : undefined
    if (group.documents && photoInput.files[0]) {
      try {
        photo = await preparePhoto(
          photoInput.files[0],
          group.maxDocumentSide,
          group.maxDocumentBytes,
        )
      } catch {
        throw new Error(
          message(
            'This photo could not be opened. Try a JPEG or PNG.',
            'Dieses Foto konnte nicht geöffnet werden. Versuche ein JPEG oder PNG.',
          ),
        )
      }
    }
    if (kind === 'receipt' && !photo)
      throw new Error(
        message('Choose a receipt photo.', 'Wähle ein Belegfoto aus.'),
      )
    const draft = {
      id: crypto.randomUUID(),
      kind,
      expense,
      photo,
      groupId: group.id,
      createdAt: Date.now(),
    }
    const saved = await offline.saveDraft(draft, editing?.id)
    if (!saved)
      throw new Error(
        message(
          'This entry changed in another tab. Open it again.',
          'Dieser Eintrag wurde in einem anderen Tab geändert. Öffne ihn erneut.',
        ),
      )
    resetForm()
    await renderOutbox()
    notice(message('Saved on this device.', 'Auf diesem Gerät gespeichert.'))
    sync()
  } catch (error) {
    notice(
      error instanceof DOMException
        ? message(
            'Could not save this entry. Check the available browser storage.',
            'Der Eintrag konnte nicht gespeichert werden. Prüfe den freien Browserspeicher.',
          )
        : error.message,
      true,
    )
  } finally {
    saving = false
    form.removeAttribute('aria-busy')
    select('save').disabled = false
    groupSelect.disabled = false
    connectionChanged()
    await renderOutbox()
  }
}

function editDraft(draft) {
  if (saving || refreshing) return
  selectGroup(draft.groupId)
  if (!group) return
  editing = { ...draft }
  select('editing').hidden = false
  select('reset-edit').hidden = false
  if (draft.kind === 'receipt' && group.receipts) kinds.value = 'receipt'
  const expense = draft.expense
  if (expense) {
    form.elements.title.value = expense.title
    form.elements.date.value = expense.date
    form.elements.notes.value = expense.notes
    select('payer').value = expense.paidBy
    const sameCurrency =
      expense.currencyCode === group.currencyCode &&
      expense.currencySymbol === group.currencySymbol &&
      expense.decimalDigits === group.decimalDigits
    if (sameCurrency)
      form.elements.amount.value = expense.amount / 10 ** expense.decimalDigits
    split.value =
      sameCurrency || expense.splitMode !== 'BY_AMOUNT'
        ? expense.splitMode
        : 'EVENLY'
    renderParticipants(
      new Map(
        expense.paidFor.map(({ participant, shares }) => [participant, shares]),
      ),
    )
  }
  updateKind()
  form.scrollIntoView({ block: 'start' })
  ;(kinds.value === 'receipt' ? photoInput : form.elements.title).focus()
}

function errorMessage(code) {
  return (
    {
      group: message(
        'The group is no longer available.',
        'Die Gruppe ist nicht mehr verfügbar.',
      ),
      account: message(
        'Sign in with the payer’s account before retrying this entry.',
        'Melde dich mit dem Konto der zahlenden Person an und versuche es erneut.',
      ),
      participants: message(
        'Participants changed. Update the group data before editing.',
        'Die Teilnehmer haben sich geändert. Aktualisiere die Gruppendaten vor dem Bearbeiten.',
      ),
      currency: message(
        'The group currency changed. Update the group data before editing.',
        'Die Gruppenwährung hat sich geändert. Aktualisiere die Gruppendaten vor dem Bearbeiten.',
      ),
      disabled: message(
        'This server has disabled receipt uploads or scanning.',
        'Auf dem Server ist der Belegupload oder Scan deaktiviert.',
      ),
      uploadDisabled: message(
        'The group or its photo uploads are no longer available.',
        'Die Gruppe oder ihr Fotoupload ist nicht mehr verfügbar.',
      ),
      invalidPhoto: message(
        'The server could not accept this photo.',
        'Der Server konnte dieses Foto nicht annehmen.',
      ),
    }[code] ??
    message(
      'The server could not accept this entry. Check its details.',
      'Der Server konnte diesen Eintrag nicht annehmen. Prüfe die Eingaben.',
    )
  )
}

function action(text, onclick) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'quiet'
  button.textContent = text
  button.addEventListener('click', onclick)
  return button
}

async function renderOutbox() {
  const drafts = await offline.readAll('drafts')
  select('outbox').hidden = drafts.length === 0
  select('forget').disabled =
    saving || refreshing || drafts.some(({ groupId }) => groupId === group?.id)
  const rows = drafts
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((draft) => {
      const row = document.createElement('li')
      const title = document.createElement('strong')
      const name = groups.find(({ id }) => id === draft.groupId)?.name
      title.textContent = [draft.expense?.title || label('receipt'), name]
        .filter(Boolean)
        .join(' · ')
      const status = document.createElement('p')
      if (draft.error) status.textContent = errorMessage(draft.error)
      else if (draft.retryCount)
        status.textContent = message(
          'Transfer paused. Spliit will retry automatically.',
          'Übertragung unterbrochen. Spliit versucht es automatisch erneut.',
        )
      else
        status.textContent = message(
          'Waiting to sync',
          'Wartet auf Synchronisierung',
        )
      const buttons = document.createElement('div')
      buttons.className = 'actions'
      const editable = !draft.attempted || draft.error
      if (editable && groups.some(({ id }) => id === draft.groupId))
        buttons.append(
          action(message('Edit', 'Bearbeiten'), () => editDraft(draft)),
        )
      if (editable)
        buttons.append(
          action(message('Discard', 'Verwerfen'), async () => {
            if (
              !confirm(
                message(
                  'Discard this local entry?',
                  'Diesen lokalen Eintrag verwerfen?',
                ),
              )
            )
              return
            if (await offline.discardDraft(draft.id)) {
              if (editing?.id === draft.id) resetForm()
            } else {
              notice(
                message(
                  'Sync has already started.',
                  'Die Synchronisierung hat bereits begonnen.',
                ),
              )
            }
            await renderOutbox()
          }),
        )
      row.append(title, status)
      if (buttons.childElementCount) row.append(buttons)
      return row
    })
  select('drafts').replaceChildren(...rows)
}

async function refreshGroup(groupId) {
  if (!groupId || saving || refreshing) return
  refreshing = true
  connectionChanged()
  groupSelect.disabled = true
  select('save').disabled = true
  select('forget').disabled = true
  try {
    const snapshot = await offline.downloadGroup(groupId)
    if (!snapshot) {
      await offline.clearHistory(groupId, true)
      navigator.serviceWorker.controller?.postMessage({
        type: 'OFFLINE_HISTORY_CLEARED',
        groupId,
      })
      if (group?.id === groupId) {
        delete group.history
        group.historyUnavailable = true
        renderHistory()
      }
      notice(
        message(
          'This group is no longer available.',
          'Diese Gruppe ist nicht mehr verfügbar.',
        ),
        true,
      )
      return
    }
    await offline.saveGroup(snapshot)
    groups = await offline.readAll('groups')
    populateGroups(groupId)
    await renderOutbox()
    notice(
      message(
        'Group data saved on this device.',
        'Gruppendaten auf diesem Gerät gespeichert.',
      ),
    )
  } catch {
    notice(
      message(
        'Could not update the group. Try again online.',
        'Die Gruppe konnte nicht aktualisiert werden. Versuche es erneut, sobald du online bist.',
      ),
      true,
    )
  } finally {
    refreshing = false
    groupSelect.disabled = false
    select('save').disabled = false
    connectionChanged()
    await renderOutbox()
  }
}

async function init() {
  if (!('serviceWorker' in navigator) || !crypto.randomUUID) {
    notice(
      message(
        'Offline capture needs a browser with service workers and a secure connection.',
        'Die Offline-Erfassung benötigt einen Browser mit Service Workern und eine sichere Verbindung.',
      ),
      true,
    )
    return
  }
  groups = await offline.readAll('groups')
  select('history').open =
    (!navigator.onLine || location.pathname !== '/offline-expenses.html') &&
    !/\/expenses\/create\/?$/.test(location.pathname)
  populateGroups(requestedGroup)
  await renderOutbox()
  connectionChanged()

  select('enable').addEventListener('click', () => refreshGroup(requestedGroup))
  select('refresh').addEventListener('click', () => refreshGroup(group?.id))
  groupSelect.addEventListener('change', async () => {
    selectGroup(groupSelect.value)
    refreshHistory()
    await renderOutbox()
  })
  select('history-more').addEventListener('click', () => {
    shownTransactions += historyPageSize
    renderHistory()
  })
  select('clear-history').addEventListener('click', async () => {
    if (!group || refreshing) return
    const current = group
    if (
      !confirm(
        message(
          'Clear saved transactions on this device?',
          'Gespeicherte Transaktionen auf diesem Gerät löschen?',
        ),
      )
    )
      return
    await offline.clearHistory(current.id)
    delete current.history
    if (group === current) renderHistory()
    navigator.serviceWorker.controller?.postMessage({
      type: 'OFFLINE_HISTORY_CLEARED',
      groupId: current.id,
    })
  })
  select('forget').addEventListener('click', async () => {
    if (
      !confirm(
        message(
          'Remove this group from this device?',
          'Diese Gruppe von diesem Gerät entfernen?',
        ),
      )
    )
      return
    if (!(await offline.forgetGroup(group.id))) return
    groups = await offline.readAll('groups')
    populateGroups()
    await renderOutbox()
  })
  kinds.addEventListener('change', updateKind)
  split.addEventListener('change', updateSplit)
  photoInput.addEventListener('change', updatePhoto)
  select('remove-photo').addEventListener('click', () => {
    photoInput.value = ''
    if (editing) editing.photo = undefined
    updatePhoto()
  })
  select('reset-edit').addEventListener('click', resetForm)
  form.addEventListener('submit', save)
  window.addEventListener('online', () => {
    connectionChanged()
    sync()
    refreshHistory()
  })
  window.addEventListener('offline', connectionChanged)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      sync()
      refreshHistory()
    }
  })
  window.setInterval(() => {
    if (!document.hidden) sync()
  }, 30_000)
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    sync()
    refreshHistory()
  })
  navigator.serviceWorker.addEventListener('message', async ({ data }) => {
    if (data?.type === 'OFFLINE_HISTORY_REFRESHED') {
      const current = groups.find(({ id }) => id === data.groupId)
      if (!current) return
      const refreshed = await offline.readGroup(current.id)
      current.history = refreshed?.history
      current.historyUnavailable = refreshed?.historyUnavailable
      if (group === current) renderHistory()
      return
    }
    if (data?.type !== 'OFFLINE_EXPENSES_CHANGED') return
    await renderOutbox()
    if (data.status === 'synced')
      notice(
        message('An entry was synced.', 'Ein Eintrag wurde synchronisiert.'),
      )
  })
  if (!(await navigator.serviceWorker.getRegistration()))
    await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
  sync()
  refreshHistory()
}

init().catch(() =>
  notice(
    message(
      'Offline storage is unavailable in this browser.',
      'Der Offline-Speicher ist in diesem Browser nicht verfügbar.',
    ),
    true,
  ),
)
