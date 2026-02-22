interface Props {
  currentMix: null | import('../types').Mix;
  onPlay: (mix: import('../types').Mix) => void;
}

export default function Home(_props: Props) {
  return <div className="min-h-screen" />;
}
