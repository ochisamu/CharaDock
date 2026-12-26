"""CharaDock local microphone worker. PCM is 16 kHz mono float32."""
import base64
import json
import sys
from collections import deque

import numpy as np
import torch

torch.set_num_threads(min(4, torch.get_num_threads()))


class TurnDetector:
    def __init__(self):
        from inworld import sava

        self.sava = sava
        self.model = sava.load("inworld/sava")
        self.reset()

    def reset(self, sensitivity=None):
        if sensitivity is not None:
            self.sensitivity = sensitivity
        self.session = self.sava.Session(self.model)
        threshold = {"high": 0.42, "low": 0.62}.get(getattr(self, "sensitivity", "normal"), 0.5)
        self.gate = self.sava.TurnSegmenter(self.sava.Policy(speech_threshold=threshold), self.model.lookahead_frames)
        self.history = deque()
        self.count = 0

    def accept(self, samples):
        self.history.append((self.count, samples))
        self.count += len(samples)
        while self.history and self.history[0][0] + len(self.history[0][1]) < self.count - 16_000 * 30:
            self.history.popleft()
        frames = self.session.push(samples)
        turns = self.gate.feed(frames)
        for turn in turns:
            if turn.kept:
                start, end = turn.start * 640, turn.end * 640
                clip = [part[max(0, start - offset):end - offset]
                        for offset, part in self.history if offset < end and offset + len(part) > start]
                if clip:
                    return {"detected": self.gate.open, "segmentComplete": True,
                            "pcm": base64.b64encode(np.concatenate(clip).astype("<f4").tobytes()).decode()}
        return {"detected": self.gate.open, "segmentComplete": False}


def main():
    detector = TurnDetector()
    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        request = json.loads(line)
        try:
            if request["method"] == "reset":
                detector.reset(request.get("sensitivity"))
                result = {}
            else:
                samples = np.frombuffer(base64.b64decode(request["pcm"], validate=True), dtype="<f4").copy()
                if not len(samples) or len(samples) > 32768 or not np.isfinite(samples).all():
                    raise ValueError("Invalid 16 kHz PCM")
                result = detector.accept(samples)
            response = {"id": request["id"], "result": result}
        except Exception as error:
            response = {"id": request["id"], "error": str(error)}
        print(json.dumps(response), flush=True)


if __name__ == "__main__":
    main()
