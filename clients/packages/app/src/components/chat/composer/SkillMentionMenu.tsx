/* oxlint-disable jsx-a11y/prefer-tag-over-role -- custom combobox popup uses ARIA listbox/option semantics while keeping button mouse affordances. */
import { useTildeMessages } from "@tilde/i18n/react";
import type { TildeSkill } from "@tilde/core/api-schemas";

export function SkillMentionMenu({
  activeIndex,
  onHover,
  onSelect,
  skills,
}: {
  activeIndex: number;
  onHover: (index: number) => void;
  onSelect: (skill: TildeSkill) => void;
  skills: TildeSkill[];
}) {
  const messages = useTildeMessages();

  if (skills.length === 0) {
    return null;
  }

  return (
    <div
      aria-label={messages.chat_skill_menu()}
      className="tilde-chat-skill-menu"
      role="listbox"
    >
      {skills.map((skill, index) => (
        <button
          aria-selected={index === activeIndex}
          className="tilde-chat-skill-option"
          key={skill.location}
          onMouseDown={(event) => {
            event.preventDefault();
            onSelect(skill);
          }}
          onMouseEnter={() => onHover(index)}
          role="option"
          type="button"
        >
          <span className="tilde-chat-skill-name">{skill.name}</span>
          <span className="tilde-chat-skill-description">
            {skill.description || skill.location}
          </span>
        </button>
      ))}
    </div>
  );
}
