import { communityMoons } from "@/mobile/src/community-mark.mjs";

export default function CommunityMark({ size = 24 }: { size?: number | string }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {communityMoons.map(({ d, color }) => <path key={d} d={d} fill={color} />)}
  </svg>;
}
