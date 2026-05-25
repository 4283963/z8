import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

const STEPS_PER_REV = 3200
const BRIDGE_URL = 'ws://localhost:8765'

let currentAngleRad = 0
let targetAngleRad = 0
let targetStepsRaw = 0
let motorRunning = false
let connected = false
let ws = null
let rateMultiplier = 1

const container = document.getElementById('canvas-container')

const scene = new THREE.Scene()
scene.background = new THREE.Color(0x050510)
scene.fog = new THREE.Fog(0x050510, 20, 120)

const camera = new THREE.PerspectiveCamera(50, container.clientWidth / container.clientHeight, 0.1, 1000)
camera.position.set(6, 4, 8)

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setSize(container.clientWidth, container.clientHeight)
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
container.appendChild(renderer.domElement)

const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.dampingFactor = 0.05
controls.minDistance = 4
controls.maxDistance = 25

const ambient = new THREE.AmbientLight(0x404060, 0.6)
scene.add(ambient)

const keyLight = new THREE.DirectionalLight(0xffffee, 1.2)
keyLight.position.set(8, 12, 6)
keyLight.castShadow = true
keyLight.shadow.mapSize.width = 2048
keyLight.shadow.mapSize.height = 2048
keyLight.shadow.camera.near = 0.5
keyLight.shadow.camera.far = 50
scene.add(keyLight)

const fillLight = new THREE.DirectionalLight(0x6688ff, 0.4)
fillLight.position.set(-6, 4, -4)
scene.add(fillLight)

const rimLight = new THREE.PointLight(0xff6644, 0.8, 20)
rimLight.position.set(0, 5, -8)
scene.add(rimLight)

function createStarField() {
  const starCount = 1500
  const geometry = new THREE.BufferGeometry()
  const positions = new Float32Array(starCount * 3)
  const colors = new Float32Array(starCount * 3)
  const sizes = new Float32Array(starCount)

  for (let i = 0; i < starCount; i++) {
    const i3 = i * 3
    const radius = 60 + Math.random() * 40
    const theta = Math.random() * Math.PI * 2
    const phi = Math.acos(2 * Math.random() - 1)

    positions[i3] = radius * Math.sin(phi) * Math.cos(theta)
    positions[i3 + 1] = radius * Math.sin(phi) * Math.sin(theta)
    positions[i3 + 2] = radius * Math.cos(phi)

    const starColor = new THREE.Color()
    const tempType = Math.random()
    if (tempType < 0.1) {
      starColor.setHSL(0.65 + Math.random() * 0.1, 0.8, 0.9)
    } else if (tempType < 0.3) {
      starColor.setHSL(0.1 + Math.random() * 0.1, 0.7, 0.85)
    } else {
      starColor.setHSL(0.55 + Math.random() * 0.1, 0.3, 0.9)
    }
    colors[i3] = starColor.r
    colors[i3 + 1] = starColor.g
    colors[i3 + 2] = starColor.b

    sizes[i] = 0.3 + Math.random() * 1.5
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1))

  const material = new THREE.PointsMaterial({
    size: 0.15,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    sizeAttenuation: true,
  })

  const stars = new THREE.Points(geometry, material)
  scene.add(stars)
  return stars
}

createStarField()

function createGround() {
  const geo = new THREE.CircleGeometry(15, 64)
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1a1a2e,
    roughness: 0.9,
    metalness: 0.1,
  })
  const ground = new THREE.Mesh(geo, mat)
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -1.5
  ground.receiveShadow = true
  scene.add(ground)
}

createGround()

function createGearGeometry(outerRadius, innerRadius, teeth, toothDepth, thickness) {
  const shape = new THREE.Shape()
  const angleStep = (Math.PI * 2) / teeth
  const toothWidth = angleStep * 0.3

  for (let i = 0; i < teeth; i++) {
    const angle = i * angleStep
    const toothCenter = angle + angleStep / 2

    const a1 = angle
    const a2 = toothCenter - toothWidth / 2
    const a3 = toothCenter - toothWidth / 4
    const a4 = toothCenter + toothWidth / 4
    const a5 = toothCenter + toothWidth / 2
    const a6 = angle + angleStep

    const r = outerRadius
    const rt = outerRadius + toothDepth

    if (i === 0) {
      shape.moveTo(Math.cos(a1) * r, Math.sin(a1) * r)
    } else {
      shape.lineTo(Math.cos(a1) * r, Math.sin(a1) * r)
    }
    shape.lineTo(Math.cos(a2) * r, Math.sin(a2) * r)
    shape.lineTo(Math.cos(a3) * rt, Math.sin(a3) * rt)
    shape.lineTo(Math.cos(a4) * rt, Math.sin(a4) * rt)
    shape.lineTo(Math.cos(a5) * r, Math.sin(a5) * r)
    shape.lineTo(Math.cos(a6) * r, Math.sin(a6) * r)
  }

  const holePath = new THREE.Path()
  holePath.absarc(0, 0, innerRadius, 0, Math.PI * 2, true)
  shape.holes.push(holePath)

  const extrudeSettings = {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.05,
    bevelSegments: 3,
  }

  const geometry = new THREE.ExtrudeGeometry(shape, extrudeSettings)
  geometry.center()
  return geometry
}

function createEquatorialMount() {
  const group = new THREE.Group()

  const baseGeo = new THREE.CylinderGeometry(1.8, 2.2, 0.6, 48)
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x3a3a4a,
    roughness: 0.6,
    metalness: 0.7,
  })
  const base = new THREE.Mesh(baseGeo, baseMat)
  base.position.y = -1.2
  base.castShadow = true
  base.receiveShadow = true
  group.add(base)

  const pillarGeo = new THREE.CylinderGeometry(0.5, 0.6, 1.8, 32)
  const pillarMat = new THREE.MeshStandardMaterial({
    color: 0x4a4a5a,
    roughness: 0.5,
    metalness: 0.7,
  })
  const pillar = new THREE.Mesh(pillarGeo, pillarMat)
  pillar.position.y = -0.3
  pillar.castShadow = true
  group.add(pillar)

  const gearGroup = new THREE.Group()
  gearGroup.position.y = 0.7

  const gearGeo = createGearGeometry(2.0, 0.8, 80, 0.15, 0.3)
  const gearMat = new THREE.MeshStandardMaterial({
    color: 0x8b7355,
    roughness: 0.4,
    metalness: 0.6,
  })
  const gear = new THREE.Mesh(gearGeo, gearMat)
  gear.rotation.x = Math.PI / 2
  gear.castShadow = true
  gearGroup.add(gear)

  const hubGeo = new THREE.CylinderGeometry(0.8, 0.8, 0.35, 48)
  const hubMat = new THREE.MeshStandardMaterial({
    color: 0x5a5a6a,
    roughness: 0.5,
    metalness: 0.7,
  })
  const hub = new THREE.Mesh(hubGeo, hubMat)
  hub.castShadow = true
  gearGroup.add(hub)

  const markerGeo = new THREE.BoxGeometry(0.1, 0.4, 0.08)
  const markerMat = new THREE.MeshStandardMaterial({
    color: 0xff4444,
    roughness: 0.3,
    metalness: 0.5,
    emissive: 0x331111,
  })
  const marker = new THREE.Mesh(markerGeo, markerMat)
  marker.position.set(1.9, 0, 0)
  gearGroup.add(marker)

  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2
    const dotGeo = new THREE.SphereGeometry(0.05, 16, 16)
    const dotMat = new THREE.MeshStandardMaterial({
      color: 0xcccccc,
      roughness: 0.3,
      metalness: 0.5,
    })
    const dot = new THREE.Mesh(dotGeo, dotMat)
    dot.position.set(Math.cos(angle) * 1.6, Math.sin(angle) * 1.6, 0.2)
    gearGroup.add(dot)
  }

  group.add(gearGroup)

  const armGeo = new THREE.CylinderGeometry(0.15, 0.15, 3.5, 24)
  const armMat = new THREE.MeshStandardMaterial({
    color: 0x555566,
    roughness: 0.5,
    metalness: 0.7,
  })
  const arm = new THREE.Mesh(armGeo, armMat)
  arm.rotation.z = Math.PI / 2
  arm.position.y = 1.0
  arm.castShadow = true
  group.add(arm)

  const counterGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.8, 24)
  const counterMat = new THREE.MeshStandardMaterial({
    color: 0x444444,
    roughness: 0.6,
    metalness: 0.8,
  })
  const counter = new THREE.Mesh(counterGeo, counterMat)
  counter.position.set(-1.8, 1.0, 0)
  counter.castShadow = true
  group.add(counter)

  const scopeGeo = new THREE.CylinderGeometry(0.25, 0.3, 2.2, 32)
  const scopeMat = new THREE.MeshStandardMaterial({
    color: 0x2a2a2a,
    roughness: 0.4,
    metalness: 0.8,
  })
  const scope = new THREE.Mesh(scopeGeo, scopeMat)
  scope.position.set(1.8, 1.0, 0)
  scope.castShadow = true
  group.add(scope)

  const scopeTipGeo = new THREE.CylinderGeometry(0.3, 0.2, 0.4, 32)
  const scopeTip = new THREE.Mesh(scopeTipGeo, scopeMat)
  scopeTip.position.set(2.9, 1.0, 0)
  scopeTip.castShadow = true
  group.add(scopeTip)

  return { group, gearGroup }
}

const { group: mountGroup, gearGroup } = createEquatorialMount()
scene.add(mountGroup)

function connect() {
  if (ws && ws.readyState === WebSocket.OPEN) return

  ws = new WebSocket(BRIDGE_URL)

  ws.onopen = () => {
    connected = true
    updateConnectionUI()
    console.log('[v3d] connected to bridge')
  }

  ws.onclose = () => {
    connected = false
    motorRunning = false
    updateConnectionUI()
    updateMotorUI()
    console.log('[v3d] disconnected from bridge, reconnecting in 2s ...')
    setTimeout(connect, 2000)
  }

  ws.onerror = (err) => {
    console.error('[v3d] websocket error:', err)
  }

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data)
      if (msg.type === 'motor_status') {
        targetStepsRaw = msg.steps
        const normalizedSteps = ((msg.steps % STEPS_PER_REV) + STEPS_PER_REV) % STEPS_PER_REV
        targetAngleRad = (normalizedSteps / STEPS_PER_REV) * Math.PI * 2
        motorRunning = msg.running
        updateHUD(msg)
        updateMotorUI()
      }
    } catch (e) {
      console.error('[v3d] parse error:', e)
    }
  }
}

function sendCommand(cmd) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(cmd))
  }
}

function updateHUD(msg) {
  document.getElementById('steps').textContent = msg.steps.toFixed(2)
  document.getElementById('angle').textContent = msg.angle_deg.toFixed(3) + '°'
  document.getElementById('rate').textContent = msg.rate.toFixed(6) + ' step/s'
}

function updateConnectionUI() {
  const el = document.getElementById('conn-status')
  if (connected) {
    el.textContent = '已连接'
    el.className = 'status on'
  } else {
    el.textContent = '断开'
    el.className = 'status off'
  }
}

function updateMotorUI() {
  const el = document.getElementById('motor-status')
  if (motorRunning) {
    el.textContent = '运行中'
    el.className = 'status on'
  } else {
    el.textContent = '停止'
    el.className = 'status off'
  }
}

document.getElementById('btn-start').addEventListener('click', () => {
  sendCommand({ target: 'motor', action: 'start' })
})

document.getElementById('btn-stop').addEventListener('click', () => {
  sendCommand({ target: 'motor', action: 'stop' })
})

document.getElementById('btn-reset').addEventListener('click', () => {
  sendCommand({ target: 'motor', action: 'set_steps', steps: 0 })
})

document.getElementById('btn-reset-home').addEventListener('click', () => {
  sendCommand({ target: 'motor', action: 'reset' })
})

const rateSlider = document.getElementById('rate-slider')
const rateVal = document.getElementById('rate-val')
rateSlider.addEventListener('input', (e) => {
  rateMultiplier = parseFloat(e.target.value)
  rateVal.textContent = rateMultiplier.toFixed(1) + 'x'
  const baseRate = (0.004178 / 360) * STEPS_PER_REV
  sendCommand({
    target: 'motor',
    action: 'set_rate',
    rate: baseRate * rateMultiplier,
  })
})

window.addEventListener('resize', () => {
  camera.aspect = container.clientWidth / container.clientHeight
  camera.updateProjectionMatrix()
  renderer.setSize(container.clientWidth, container.clientHeight)
})

const clock = new THREE.Clock()

function animate() {
  requestAnimationFrame(animate)

  const delta = clock.getDelta()

  let angleDiff = targetAngleRad - currentAngleRad
  angleDiff = Math.atan2(Math.sin(angleDiff), Math.cos(angleDiff))
  currentAngleRad += angleDiff * Math.min(1, delta * 12)

  gearGroup.rotation.y = currentAngleRad

  controls.update()
  renderer.render(scene, camera)
}

connect()
animate()
