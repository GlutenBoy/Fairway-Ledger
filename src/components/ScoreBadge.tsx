interface ScoreNotationProps {
  strokes: number;
  par: 3 | 4 | 5;
  size?: 'sm' | 'md';
}

export function getScoreLabel(strokes: number, par: number): string {
  const diff = strokes - par;
  if (diff <= -3) return 'Albatross or better';
  if (diff === -2) return 'Eagle';
  if (diff === -1) return 'Birdie';
  if (diff === 0) return 'Par';
  if (diff === 1) return 'Bogey';
  if (diff === 2) return 'Double Bogey';
  return `+${diff}`;
}

export function ScoreNotation({ strokes, par, size = 'sm' }: ScoreNotationProps) {
  const diff = strokes - par;
  const dim = size === 'md' ? 'w-8 h-8 text-sm' : 'w-7 h-7 text-xs';

  if (diff <= -2) {
    return (
      <span
        title={getScoreLabel(strokes, par)}
        className={`inline-flex items-center justify-center ${dim} rounded-full border-2 border-[#F5C451] bg-[#F5C451]/15 text-[#FDE68A] font-mono font-semibold tabular-nums ring-1 ring-inset ring-[#F5C451]`}
      >
        {strokes}
      </span>
    );
  }

  if (diff === -1) {
    return (
      <span
        title="Birdie"
        className={`inline-flex items-center justify-center ${dim} rounded-full border border-[#4ADE80] bg-[#166534]/55 text-[#86EFAC] font-mono font-semibold tabular-nums`}
      >
        {strokes}
      </span>
    );
  }

  if (diff === 0) {
    return (
      <span
        title="Par"
        className={`inline-flex items-center justify-center ${dim} text-[#E6ECE9] font-mono font-medium tabular-nums`}
      >
        {strokes}
      </span>
    );
  }

  if (diff === 1) {
    return (
      <span
        title="Bogey"
        className={`inline-flex items-center justify-center ${dim} rounded-xs border border-[#FB923C] bg-[#9A3412]/30 text-[#FDBA74] font-mono font-semibold tabular-nums`}
      >
        {strokes}
      </span>
    );
  }

  return (
    <span
      title={getScoreLabel(strokes, par)}
      className={`inline-flex items-center justify-center ${dim} rounded-xs border-2 border-[#F87171] bg-[#7F1D1D]/45 text-[#FCA5A5] font-mono font-semibold tabular-nums`}
    >
      {strokes}
    </span>
  );
}
