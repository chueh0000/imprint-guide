"""離線真實印文色度分割與完整度（Ground Truth）計算腳本。"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import cv2
import numpy as np


def segment_cinnabar_ink(warped_bgr: np.ndarray, a_threshold: int = 148) -> np.ndarray:
    """從透視校正後的印卡 ROI 分割硃砂紅墨（不受白紙高亮度干擾）。"""
    lab = cv2.cvtColor(warped_bgr, cv2.COLOR_BGR2LAB)
    a_channel = lab[:, :, 1]  # OpenCV Lab 中 128 為中性灰，數值越大越紅
    # 結合 Otsu 或固定色度門檻（建議先以 5 張樣本確認門檻，通常約 145~155）
    _, ink_mask = cv2.threshold(a_channel, a_threshold, 255, cv2.THRESH_BINARY)
    return ink_mask


def compute_metrics(ink_mask: np.ndarray, golden_mask: np.ndarray) -> dict[str, float]:
    """與對齊後之滿分標準印文模板比對 Recall（筆畫覆蓋率）與 IoU（含溢墨懲罰）。"""
    ink = ink_mask > 0
    ref = golden_mask > 0
    inter = np.logical_and(ink, ref).sum()
    union = np.logical_or(ink, ref).sum()
    return {
        "recall_completeness": float(inter / max(ref.sum(), 1)),
        "iou_quality": float(inter / max(union, 1)),
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Segment cinnabar seal ink and compute Recall/IoU against a golden mask."
    )
    parser.add_argument("--image", required=True, type=Path, help="Rectified BGR seal image")
    parser.add_argument("--golden", required=True, type=Path, help="Aligned binary golden mask image")
    parser.add_argument(
        "--threshold",
        type=int,
        default=148,
        help="CIE Lab a* threshold for red ink segmentation (default: 148)",
    )
    parser.add_argument(
        "--out-mask",
        type=Path,
        default=None,
        help="Optional output path to save the segmented binary mask PNG",
    )
    args = parser.parse_args()

    warped_bgr = cv2.imread(str(args.image), cv2.IMREAD_COLOR)
    if warped_bgr is None:
        raise FileNotFoundError(f"Could not read seal image: {args.image}")

    golden_mask = cv2.imread(str(args.golden), cv2.IMREAD_GRAYSCALE)
    if golden_mask is None:
        raise FileNotFoundError(f"Could not read golden mask: {args.golden}")

    ink_mask = segment_cinnabar_ink(warped_bgr, a_threshold=args.threshold)
    if ink_mask.shape != golden_mask.shape:
        golden_mask = cv2.resize(
            golden_mask,
            (ink_mask.shape[1], ink_mask.shape[0]),
            interpolation=cv2.INTER_NEAREST,
        )

    if args.out_mask is not None:
        args.out_mask.parent.mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(args.out_mask), ink_mask)

    metrics = compute_metrics(ink_mask, golden_mask)
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
