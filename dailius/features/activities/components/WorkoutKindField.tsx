import type { WorkoutKind } from "@/features/planning/services/workoutRules";

export function WorkoutKindField({ value, onChange }: { value?: WorkoutKind | null; onChange: (value: WorkoutKind | null) => void }) {
  return <label className="block text-sm">Activity classification
    <select className="ml-2 rounded border p-2" value={value ?? ""} onChange={event => onChange((event.target.value || null) as WorkoutKind | null)}>
      <option value="">Default (intensity unmarked)</option>
      <option value="non-exercise">Non-exercise</option><option value="exercise">Exercise (intensity unmarked)</option>
      <option value="easy">Easy workout</option><option value="hard">Hard workout</option>
    </select>
  </label>;
}
