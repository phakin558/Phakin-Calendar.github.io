<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useSettingsStore, useTimetableStore, useHomeworkStore, loadFromLocal, startAutosave, exportToFile, importFromJSON, buildExportData } from './stores.js'

const settings = useSettingsStore()
const timetable = useTimetableStore()
const homework = useHomeworkStore()
const tab = ref('schedule')
const view = ref('week')
const selectedDay = ref(timetable.days[0])
const modal = ref('')
const editing = ref(null)
const message = ref('')
const themeOpen = ref(false)
const shareLink = ref('')
const incoming = ref('')
const presets = ['#6754c8','#d05a81','#257caa','#16836d','#b36b24','#a653b7']
const fileInput = ref(null)
const start = 8 * 60
const end = 20 * 60
const hours = Array.from({ length: 13 }, (_, i) => String(i + 8).padStart(2, '0') + ':00')
const classForm = ref({})
const taskForm = ref({})
const taskFilter = ref('all')
const taskSort = ref('asc')
const hiddenSubjects = ref([])
const dragged = ref(null)
const taskDrag = ref(null)
const activeDrop = ref('')
let touchDrag = null
const taskStates = [
  { key:'pending', label:'ยังไม่เสร็จ' },
  { key:'completed', label:'เสร็จแล้ว' },
]
let stopSave
let toastTimer

function notify(text) {
  message.value = text
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { message.value = '' }, 3500)
}
function minutes(t) {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}
function openClass(c = null, day = selectedDay.value, time = '09:00') {
  editing.value = c?.id ?? null
  classForm.value = c ? { ...c } : { subject:'', code:'', day, startTime:time, endTime:toTime(Math.min(end, minutes(time) + 60)), room:'', color:settings.accent }
  modal.value = 'class'
}
function toTime(m) {
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')
}
function trackTime(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
  return Math.min(end - 30, start + Math.round(fraction * (end - start) / 30) * 30)
}
function startDrag(event, c) {
  dragged.value = { id:c.id, duration:minutes(c.endTime) - minutes(c.startTime) }
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', c.id)
}
function dropClass(event, day) {
  if (!dragged.value) return
  const { id, duration } = dragged.value
  const s = Math.max(start, Math.min(trackTime(event), end - duration))
  timetable.updateClass(id, { day, startTime:toTime(s), endTime:toTime(s + duration) })
  dragged.value = null
  notify('ย้ายคาบเรียนแล้ว')
}
function saveClass() {
  const c = classForm.value
  if (!c.subject.trim() || !c.startTime || !c.endTime || c.startTime >= c.endTime) {
    notify('กรุณาระบุชื่อวิชาและช่วงเวลาให้ถูกต้อง'); return
  }
  if (c.startTime < '08:00' || c.endTime > '20:00') {
    notify('กรุณาเลือกเวลาระหว่าง 08:00–20:00'); return
  }
  if (editing.value) timetable.updateClass(editing.value, { ...c })
  else timetable.addClass(c)
  selectedDay.value = c.day
  modal.value = ''
  notify('บันทึกวิชาแล้ว')
}
function openTask(t = null) {
  editing.value = t?.id ?? null
  taskForm.value = t ? { ...t } : { title:'', subject:'', dueDate:'', notes:'', color:'' }
  modal.value = 'task'
}
function addSubjectTask(subject) {
  openTask()
  taskForm.value.subject = subject
}
function startTaskDrag(event, task) {
  taskDrag.value = task.id
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', task.id)
}
function endTaskDrag() {
  taskDrag.value = null
  activeDrop.value = ''
}
function dropKey(subject, status) { return JSON.stringify([subject, status]) }
function dropTask(subject, color, status) {
  if (!taskDrag.value) return
  homework.moveTask(taskDrag.value, subject, color, status)
  endTaskDrag()
  notify(status === 'completed' ? 'ย้ายไปงานที่เสร็จแล้ว' : 'ย้ายไปงานที่ยังไม่เสร็จ')
}
function leaveDrop(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) activeDrop.value = ''
}
function touchStart(event, task) {
  if (event.pointerType === 'mouse') return
  event.preventDefault()
  touchDrag = { pointerId:event.pointerId, id:task.id }
  taskDrag.value = task.id
  event.currentTarget.setPointerCapture(event.pointerId)
}
function touchMove(event) {
  if (!touchDrag || touchDrag.pointerId !== event.pointerId) return
  const zone = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-task-zone]')
  activeDrop.value = zone?.dataset.taskZone || ''
}
function touchEnd(event) {
  if (!touchDrag || touchDrag.pointerId !== event.pointerId) return
  const key = activeDrop.value
  if (key) {
    const [subject, status] = JSON.parse(key)
    const group = subjectGroups.value.find(g => g.subject === subject)
    if (group) dropTask(subject, group.color, status)
  }
  touchDrag = null
  endTaskDrag()
}
function touchCancel() { touchDrag = null; endTaskDrag() }
function hideSubject(subject) {
  if (!hiddenSubjects.value.includes(subject)) hiddenSubjects.value.push(subject)
}
function restoreSubject(subject) {
  hiddenSubjects.value = hiddenSubjects.value.filter(s => s !== subject)
}
watch(hiddenSubjects, value => {
  localStorage.setItem('my-kmitl-hidden-subjects', JSON.stringify(value))
}, { deep:true })
const subjects = computed(() => [...new Map(timetable.classes.map(c => [c.subject, c.color])).entries()])
function saveTask() {
  const t = taskForm.value
  if (!t.title.trim() || !t.subject) { notify('กรุณาระบุชื่องานและวิชา'); return }
  t.color = subjects.value.find(([s]) => s === t.subject)?.[1] || t.color
  if (editing.value) homework.updateTask(editing.value, { ...t })
  else homework.addTask(t)
  modal.value = ''
  notify('บันทึกงานแล้ว')
}
function removeItem(kind, id) {
  if (!window.confirm(kind === 'class' ? 'ลบวิชานี้หรือไม่?' : 'ลบงานนี้หรือไม่?')) return false
  if (kind === 'class') timetable.removeClass(id)
  else homework.removeTask(id)
  notify('ลบรายการแล้ว')
  return true
}
function blockStyle(c, lane) {
  const s = Math.max(start, minutes(c.startTime))
  const e = Math.min(end, minutes(c.endTime))
  if (e <= s) return { display:'none' }
  return {
    left: ((s - start) / (end - start) * 100) + '%',
    width: ((e - s) / (end - start) * 100) + '%',
    top: (lane.index * 76 + 5) + 'px',
    background: c.color || settings.accent,
  }
}
// Assign overlapping classes to separate rows.
const rows = computed(() => timetable.days.map(day => {
  const ends = []
  const classes = timetable.classesByDay[day].map(c => {
    let index = ends.findIndex(e => e <= minutes(c.startTime))
    if (index < 0) index = ends.length
    ends[index] = minutes(c.endTime)
    return { ...c, lane: { index } }
  })
  return { day, classes, height: Math.max(1, ends.length) * 76 + 10 }
}))
const dayClasses = computed(() => timetable.classesByDay[selectedDay.value] || [])
function todayString() {
  const d = new Date()
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}
function overdue(t) { return !t.done && t.dueDate && t.dueDate < todayString() }
function dateLabel(d) {
  if (!d) return 'ไม่ระบุวันส่ง'
  return new Date(d + 'T12:00:00').toLocaleDateString('th-TH', { day:'numeric', month:'short', year:'numeric' })
}
const subjectGroups = computed(() => {
  let tasks = [...homework.tasks]
  if (taskFilter.value === 'pending') tasks = tasks.filter(t => !t.done)
  if (taskFilter.value === 'done') tasks = tasks.filter(t => t.done)
  if (taskFilter.value === 'overdue') tasks = tasks.filter(overdue)
  tasks.sort((a,b) => {
    const x = a.dueDate || '9999', y = b.dueDate || '9999'
    return taskSort.value === 'asc' ? x.localeCompare(y) : y.localeCompare(x)
  })
  const allSubjects = new Map(subjects.value)
  homework.tasks.forEach(t => {
    if (!allSubjects.has(t.subject)) allSubjects.set(t.subject, t.color || settings.accent)
  })
  return [...allSubjects.entries()].map(([subject, color]) => ({
    subject, color, items:tasks.filter(t => t.subject === subject),
    total:homework.tasks.filter(t => t.subject === subject).length,
  }))
})
const visibleGroups = computed(() => subjectGroups.value.filter(g =>
  !hiddenSubjects.value.includes(g.subject) && (taskFilter.value === 'all' || g.items.length)
))
const hiddenGroups = computed(() => subjectGroups.value.filter(g => hiddenSubjects.value.includes(g.subject)))
function exportBackup() { exportToFile(timetable, homework); notify('ดาวน์โหลดไฟล์สำรองแล้ว') }
async function readFile(event) {
  const f = event.target.files?.[0]
  event.target.value = ''
  if (!f) return
  try {
    incoming.value = await f.text()
    JSON.parse(incoming.value)
    modal.value = 'import'
  } catch { notify('อ่านไฟล์ JSON ไม่สำเร็จ') }
}
function applyImport() {
  try {
    importFromJSON(incoming.value, timetable, homework)
    modal.value = ''; incoming.value = ''
    notify('นำเข้าข้อมูลสำเร็จ')
  } catch (e) { notify(e.message || 'นำเข้าข้อมูลไม่สำเร็จ') }
}
function makeShare() {
  const bytes = new TextEncoder().encode(JSON.stringify(buildExportData(timetable, homework)))
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  const encoded = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  shareLink.value = location.origin + location.pathname + '#backup=' + encoded
  modal.value = 'share'
}
async function copyLink() {
  try { await navigator.clipboard.writeText(shareLink.value); notify('คัดลอกลิงก์แล้ว') }
  catch { notify('กรุณาเลือกลิงก์แล้วคัดลอก') }
}
function handleHash() {
  if (!location.hash.startsWith('#backup=')) return
  try {
    const encoded = location.hash.slice(8).replace(/-/g, '+').replace(/_/g, '/')
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0))
    incoming.value = new TextDecoder().decode(bytes)
    JSON.parse(incoming.value)
    modal.value = 'import'
  } catch { notify('ลิงก์สำรองไม่ถูกต้อง') }
  history.replaceState(null, '', location.pathname + location.search)
}
function onKey(e) { if (e.key === 'Escape') { modal.value = ''; themeOpen.value = false } }
onMounted(() => {
  try {
    const saved = JSON.parse(localStorage.getItem('my-kmitl-hidden-subjects') || '[]')
    if (Array.isArray(saved)) hiddenSubjects.value = saved.filter(s => typeof s === 'string')
  } catch { hiddenSubjects.value = [] }
  loadFromLocal(timetable, homework)
  stopSave = startAutosave(timetable, homework)
  handleHash()
  window.addEventListener('hashchange', handleHash)
  window.addEventListener('keydown', onKey)
})
onUnmounted(() => {
  stopSave?.()
  clearTimeout(toastTimer)
  window.removeEventListener('hashchange', handleHash)
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <div class="top-inner">
        <div class="brand"><span class="brand-mark">K</span><div><strong>MY KMITL</strong><small>Student planner</small></div></div>
        <div class="top-actions">
          <button class="quiet" @click="themeOpen = !themeOpen" :aria-expanded="themeOpen">ธีม</button>
          <button class="quiet" @click="settings.toggleTheme">{{ settings.theme === 'dark' ? 'โหมดสว่าง' : 'โหมดมืด' }}</button>
          <button class="quiet" @click="modal = 'data'">ข้อมูล</button>
        </div>
        <div v-if="themeOpen" class="theme-pop">
          <strong>สีประจำเว็บ</strong>
          <div class="swatches"><button v-for="p in presets" :key="p" :style="{ background:p }" :aria-label="p" @click="settings.setAccent(p)"></button></div>
          <label>เลือกสีเอง <input type="color" :value="settings.accent" @input="settings.setAccent($event.target.value)"></label>
        </div>
      </div>
    </header>
    <main class="page">
      <nav class="nav" aria-label="เมนูหลัก">
        <button :class="{ active:tab === 'schedule' }" @click="tab = 'schedule'">ตารางเรียน</button>
        <button :class="{ active:tab === 'tasks' }" @click="tab = 'tasks'">การบ้าน</button>
      </nav>
      <section v-if="tab === 'schedule'">
        <div class="hero">
          <div><p class="eyebrow">WEEKLY PLANNER</p><h1>ตารางเรียน</h1><p class="subtitle">ภาพรวมวิชาเรียนประจำสัปดาห์</p></div>
          <button class="primary" @click="openClass()">+ เพิ่มวิชา</button>
        </div>
        <div class="stats">
          <div><strong>{{ timetable.classes.length }}</strong><span>คาบเรียน</span></div>
          <div><strong>{{ rows.filter(r => r.classes.length).length }}</strong><span>วันที่มีเรียน</span></div>
          <div><strong>08:00–20:00</strong><span>ช่วงเวลา</span></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>แผนประจำสัปดาห์</h2>
            <div class="seg"><button :class="{ active:view === 'week' }" @click="view = 'week'">สัปดาห์</button><button :class="{ active:view === 'list' }" @click="view = 'list'">รายการ</button></div>
          </div>
          <div v-if="view === 'week'" class="week-view">
            <div class="timeline">
              <div class="time-head"><span></span><div class="hours"><span v-for="h in hours" :key="h">{{ h }}</span></div></div>
              <div v-for="row in rows" :key="row.day" class="time-row">
                <div class="day-name">{{ row.day }}</div>
                <div class="track" :style="{ height:row.height + 'px' }"
                     @dragover.prevent @drop.prevent="dropClass($event, row.day)"
                     @dblclick.self="openClass(null, row.day, toTime(trackTime($event)))">
                  <button v-for="c in row.classes" :key="c.id" class="class-block" :style="blockStyle(c, c.lane)"
                          draggable="true" @dragstart="startDrag($event, c)" @dragend="dragged = null"
                          @click="openClass(c)" @dblclick.stop
                          :title="c.subject + ' · ' + c.startTime + '–' + c.endTime + (c.room ? ' · ' + c.room : '')">
                    <strong>{{ c.subject }}</strong><small>{{ c.startTime }}–{{ c.endTime }}</small>
                    <small v-if="c.room" class="block-room">ห้อง {{ c.room }}</small>
                  </button>
                </div>
              </div>
            </div>
          </div>
          <div :class="{ 'mobile-week':view === 'week' }" v-if="view === 'list' || view === 'week'">
            <div v-if="view === 'week'" class="day-tabs">
              <button v-for="d in timetable.days" :key="d" :class="{ active:selectedDay === d }" @click="selectedDay = d">{{ d }}</button>
            </div>
            <template v-for="row in rows" :key="row.day">
              <div v-if="(view === 'list' || row.day === selectedDay) && row.classes.length" class="list-day">
                <h3>{{ row.day }}</h3>
                <div v-for="c in row.classes" :key="c.id" class="item" :style="{ '--item-color':c.color }">
                  <div class="item-main"><strong>{{ c.subject }}</strong><small>{{ c.startTime }}–{{ c.endTime }}<template v-if="c.room"> · {{ c.room }}</template><template v-if="c.code"> · {{ c.code }}</template></small></div>
                  <div class="item-actions"><button @click="openClass(c)">แก้ไข</button><button @click="removeItem('class', c.id)">ลบ</button></div>
                </div>
              </div>
            </template>
            <p v-if="view === 'week' && !dayClasses.length" class="empty">ไม่มีวิชาในวันนี้</p>
          </div>
          <p v-if="!timetable.classes.length" class="empty">ยังไม่มีวิชา กดเพิ่มวิชาเพื่อเริ่มต้น</p>
        </div>
      </section>
      <section v-else>
        <div class="hero"><div><p class="eyebrow">ASSIGNMENTS</p><h1>การบ้าน</h1><p class="subtitle">ติดตามงานและกำหนดส่ง</p></div><button class="primary" @click="openTask()">+ เพิ่มงาน</button></div>
        <div class="stats"><div><strong>{{ homework.pending.length }}</strong><span>ยังไม่เสร็จ</span></div><div><strong>{{ homework.completed.length }}</strong><span>เสร็จแล้ว</span></div><div><strong>{{ homework.tasks.filter(overdue).length }}</strong><span>เลยกำหนด</span></div></div>
        <div class="tasks-panel">
          <div class="panel-head"><h2>การบ้านแยกตามวิชา</h2><div class="filters">
            <select v-model="taskFilter" aria-label="กรองงาน"><option value="all">ทั้งหมด</option><option value="pending">ยังไม่เสร็จ</option><option value="done">เสร็จแล้ว</option><option value="overdue">เลยกำหนด</option></select>
            <select v-model="taskSort" aria-label="เรียงกำหนดส่ง"><option value="asc">ส่งเร็วสุดก่อน</option><option value="desc">ส่งช้าสุดก่อน</option></select>
          </div></div>
          <p class="drag-hint">ลากงานไปยังกล่องวิชาหรือสถานะที่ต้องการ บนมือถือให้ลากที่ปุ่ม ⠿</p>
          <div class="subject-grid">
            <article v-for="group in visibleGroups" :key="group.subject" class="subject-card" :style="{ '--item-color':group.color || settings.accent }">
              <div class="subject-head">
                <div><h3>{{ group.subject }}</h3><small>{{ group.total }} งาน</small></div>
                <button class="hide-subject" @click="hideSubject(group.subject)">ซ่อนกล่อง</button>
              </div>
              <div v-for="state in taskStates" :key="state.key" class="task-zone"
                   :data-task-zone="dropKey(group.subject, state.key)"
                   :class="{ 'drop-active':activeDrop === dropKey(group.subject, state.key), 'zone-done':state.key === 'completed' }"
                   @dragover.prevent="taskDrag && (activeDrop = dropKey(group.subject, state.key))"
                   @dragleave="leaveDrop" @drop.prevent="dropTask(group.subject, group.color, state.key)">
                <h4>{{ state.label }} · {{ group.items.filter(t => (t.done ? 'completed' : 'pending') === state.key).length }}</h4>
                <TransitionGroup name="task-list" tag="div">
                  <div v-for="t in group.items.filter(t => (t.done ? 'completed' : 'pending') === state.key)" :key="t.id"
                       class="item task-item" :class="{ completed:t.done, 'is-dragging':taskDrag === t.id }"
                       :style="{ '--item-color':t.color || settings.accent }"
                       draggable="true" @dragstart="startTaskDrag($event, t)" @dragend="endTaskDrag">
                    <span class="drag-grip" aria-hidden="true" @pointerdown="touchStart($event, t)"
                          @pointermove="touchMove" @pointerup="touchEnd" @pointercancel="touchCancel">⠿</span>
                    <input type="checkbox" :checked="t.done" :aria-label="'เปลี่ยนสถานะ ' + t.title" @change="homework.toggleDone(t.id)">
                    <div class="item-main"><strong>{{ t.title }}</strong><small :class="{ late:overdue(t) }">{{ dateLabel(t.dueDate) }}</small><small v-if="t.notes">{{ t.notes }}</small></div>
                    <div class="item-actions"><button @click="openTask(t)">แก้ไข</button><button @click="removeItem('task', t.id)">ลบ</button></div>
                  </div>
                </TransitionGroup>
              </div>
              <p v-if="!group.items.length" class="subject-empty">ยังไม่มีการบ้าน</p>
              <button class="add-subject-task" @click="addSubjectTask(group.subject)">+ เพิ่มงานในวิชานี้</button>
            </article>
          </div>
          <p v-if="!visibleGroups.length" class="empty">ไม่พบกล่องวิชาที่แสดงอยู่</p>
          <details v-if="hiddenGroups.length" class="hidden-subjects">
            <summary>กล่องที่ซ่อนอยู่ ({{ hiddenGroups.length }})</summary>
            <div v-for="group in hiddenGroups" :key="group.subject" class="hidden-row">
              <span>{{ group.subject }}</span><button @click="restoreSubject(group.subject)">แสดงกล่อง</button>
            </div>
          </details>
        </div>
      </section>
      <footer>MY KMITL · Student planner</footer>
    </main>
    <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="readFile">
    <div v-if="modal" class="overlay" @click.self="modal = ''">
      <div class="dialog" role="dialog" aria-modal="true" aria-label="หน้าต่างจัดการ">
        <div class="dialog-head"><h2>{{ modal === 'class' ? (editing ? 'แก้ไขวิชา' : 'เพิ่มวิชา') : modal === 'task' ? (editing ? 'แก้ไขงาน' : 'เพิ่มงาน') : modal === 'data' ? 'จัดการข้อมูล' : modal === 'share' ? 'ส่งต่อข้อมูล' : 'นำเข้าข้อมูล' }}</h2><button class="close" @click="modal = ''" aria-label="ปิด">×</button></div>
        <form v-if="modal === 'class'" @submit.prevent="saveClass">
          <div class="form-grid">
            <label class="full">ชื่อวิชา<input v-model="classForm.subject" required></label>
            <label>รหัสวิชา<input v-model="classForm.code"></label>
            <label>วัน<select v-model="classForm.day"><option v-for="d in timetable.days" :key="d">{{ d }}</option></select></label>
            <label>เริ่ม<input type="time" v-model="classForm.startTime" min="08:00" max="19:59" required></label>
            <label>สิ้นสุด<input type="time" v-model="classForm.endTime" min="08:01" max="20:00" required></label>
            <label>ห้องเรียน<input v-model="classForm.room"></label>
            <label>สีวิชา<input type="color" v-model="classForm.color"></label>
          </div>
          <div class="dialog-actions"><button v-if="editing" type="button" class="danger" @click="removeItem('class', editing) && (modal = '')">ลบวิชา</button><button type="submit" class="primary">บันทึก</button></div>
        </form>
        <form v-else-if="modal === 'task'" @submit.prevent="saveTask">
          <div class="form-grid">
            <label class="full">ชื่องาน<input v-model="taskForm.title" required></label>
            <label class="full">วิชา<select v-model="taskForm.subject" required><option disabled value="">เลือกวิชา</option><option v-if="taskForm.subject && !subjects.some(([s]) => s === taskForm.subject)" :value="taskForm.subject">{{ taskForm.subject }}</option><option v-for="[s] in subjects" :key="s" :value="s">{{ s }}</option></select></label>
            <label class="full">กำหนดส่ง (เว้นว่างได้)<input type="date" v-model="taskForm.dueDate"></label>
            <label class="full">หมายเหตุ<textarea v-model="taskForm.notes" rows="3"></textarea></label>
          </div>
          <div class="dialog-actions"><button type="submit" class="primary">บันทึก</button></div>
        </form>
        <div v-else-if="modal === 'data'" class="dialog-body">
          <p>ข้อมูลจะบันทึกในเบราว์เซอร์นี้โดยอัตโนมัติ ส่งออกสำเนาเพื่อนำไปใช้บนเครื่องอื่นได้</p>
          <button class="quiet" @click="exportBackup">ดาวน์โหลด JSON</button>
          <button class="quiet" @click="fileInput.click()">นำเข้า JSON</button>
          <button class="primary" @click="makeShare">สร้างลิงก์สำเนา</button>
        </div>
        <div v-else-if="modal === 'share'" class="dialog-body">
          <p>ลิงก์นี้มีสำเนาข้อมูลตารางและการบ้าน ณ ตอนสร้าง แชร์เฉพาะกับเครื่องหรือคนที่ต้องการให้เห็นข้อมูล</p>
          <textarea :value="shareLink" readonly rows="4" @focus="$event.target.select()"></textarea>
          <button class="primary" @click="copyLink">คัดลอกลิงก์</button>
        </div>
        <div v-else-if="modal === 'import'" class="dialog-body">
          <p>การนำเข้าจะแทนที่ตารางเรียนและการบ้านบนเครื่องนี้ ควรดาวน์โหลดสำเนาปัจจุบันไว้ก่อน</p>
          <button class="quiet" @click="exportBackup">สำรองข้อมูลปัจจุบัน</button>
          <button class="primary" @click="applyImport">ยืนยันนำเข้า</button>
        </div>
      </div>
    </div>
    <div v-if="message" class="toast" role="status">{{ message }}</div>
  </div>
</template>
