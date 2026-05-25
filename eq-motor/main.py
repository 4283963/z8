import asyncio
import json
import time
import math
import websockets

STEPS_PER_REVOLUTION = 3200
SIDEREAL_RATE_DEG_PER_SEC = 0.004178
SIDEREAL_STEPS_PER_SEC = (SIDEREAL_RATE_DEG_PER_SEC / 360.0) * STEPS_PER_REVOLUTION
RESET_RATE_STEPS_PER_SEC = SIDEREAL_STEPS_PER_SEC * 200

BRIDGE_URL = "ws://localhost:8765"


class StepperMotor:
    def __init__(self):
        self.steps = 0.0
        self.initial_steps = 0.0
        self.running = False
        self.rate = SIDEREAL_STEPS_PER_SEC
        self.last_update = time.time()
        self.resetting = False

    def start(self):
        self.running = True
        self.last_update = time.time()

    def stop(self):
        self.running = False
        self.resetting = False

    def set_rate(self, rate):
        self.rate = rate

    def set_steps(self, steps):
        self.steps = steps

    def mark_initial(self):
        self.initial_steps = self.steps
        print(f"[motor] initial position marked at steps={self.initial_steps:.2f}")

    def reset_to_initial(self):
        self.resetting = True
        self.running = True
        self.last_update = time.time()
        print(f"[motor] resetting from {self.steps:.2f} to {self.initial_steps:.2f}")

    def update(self):
        now = time.time()
        elapsed = now - self.last_update
        self.last_update = now

        if self.resetting:
            diff = self.initial_steps - self.steps
            if abs(diff) < 0.5:
                self.steps = self.initial_steps
                self.resetting = False
                self.running = False
                print(f"[motor] reset complete at {self.steps:.2f}")
                return
            direction = 1 if diff > 0 else -1
            step = min(abs(diff), RESET_RATE_STEPS_PER_SEC * elapsed)
            self.steps += direction * step
            return

        if not self.running:
            return
        self.steps += self.rate * elapsed

    def get_angle_deg(self):
        return (self.steps / STEPS_PER_REVOLUTION) * 360.0

    def get_status(self):
        return {
            "type": "motor_status",
            "steps": self.steps,
            "angle_deg": self.get_angle_deg(),
            "running": self.running,
            "rate": self.rate,
            "resetting": self.resetting,
            "initial_steps": self.initial_steps,
            "steps_per_rev": STEPS_PER_REVOLUTION,
        }


motor = StepperMotor()


async def send_status(ws):
    while True:
        motor.update()
        status = motor.get_status()
        try:
            await ws.send(json.dumps(status))
        except websockets.exceptions.ConnectionClosed:
            break
        await asyncio.sleep(0.05)


async def handle_commands(ws):
    async for message in ws:
        try:
            cmd = json.loads(message)
        except json.JSONDecodeError:
            continue

        target = cmd.get("target")
        if target != "motor":
            continue

        action = cmd.get("action")
        if action == "start":
            motor.start()
            print(f"[motor] started, rate={motor.rate:.6f} steps/s")
        elif action == "stop":
            motor.stop()
            print("[motor] stopped")
        elif action == "set_rate":
            rate = cmd.get("rate", motor.rate)
            motor.set_rate(rate)
            print(f"[motor] rate set to {rate:.6f} steps/s")
        elif action == "set_steps":
            steps = cmd.get("steps", motor.steps)
            motor.set_steps(steps)
            print(f"[motor] steps set to {steps}")
        elif action == "mark_initial":
            motor.mark_initial()
        elif action == "reset":
            motor.reset_to_initial()


async def main():
    print(f"[motor] connecting to bridge at {BRIDGE_URL} ...")
    while True:
        try:
            async with websockets.connect(BRIDGE_URL, additional_headers={"X-Client-Type": "motor"}) as ws:
                print("[motor] connected")
                motor.mark_initial()
                await asyncio.gather(
                    send_status(ws),
                    handle_commands(ws),
                )
        except (websockets.exceptions.ConnectionClosed, ConnectionRefusedError, OSError) as e:
            print(f"[motor] disconnected: {e}, retrying in 2s ...")
            await asyncio.sleep(2)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\n[motor] exit")
