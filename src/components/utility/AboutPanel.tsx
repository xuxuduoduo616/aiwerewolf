import React from 'react';
import { ChevronDown, CornerDownLeft, Vote } from 'lucide-react';
import { ABOUT_FLOW, ABOUT_QA } from '../../data/aboutQa';

const AboutPanel: React.FC<{ onOpenHelp: () => void }> = ({ onOpenHelp }) => (
  <>
    <p className="utility-lead">
      Game rules and suspicion scores make the decisions. Language models write the dialogue. This page explains how the two fit together.
    </p>
    <figure className="about-flow" aria-labelledby="about-flow-title">
      <figcaption id="about-flow-title">How one event becomes a speech and a vote</figcaption>
      <ol>
        {ABOUT_FLOW.map(step => (
          <li key={step.title}><strong>{step.title}</strong><span>{step.detail}</span></li>
        ))}
      </ol>
      <p><CornerDownLeft aria-hidden="true" />The finished speech is a new event, so the cycle starts again.</p>
      <p><Vote aria-hidden="true" />Votes and night actions come straight from the suspicion scores. They do not pass through the model.</p>
    </figure>
    {ABOUT_QA.map(group => (
      <section key={group.id} className="about-group" aria-labelledby={`about-${group.id}`}>
        <h2 id={`about-${group.id}`}>{group.title}</h2>
        {group.items.map(item => (
          <details key={item.id}>
            <summary>{item.question}<ChevronDown aria-hidden="true" /></summary>
            <div className="about-answer">
              <p>{item.answer[0]}</p>
              {item.id !== 'votes' && item.answer.slice(1).map(text => <p key={text}>{text}</p>)}
              {item.points && <ul>{item.points.map(point => <li key={point}>{point}</li>)}</ul>}
              {item.table && (
                <table>
                  <caption>{item.table.caption}</caption>
                  <thead><tr>{item.table.head.map(cell => <th key={cell} scope="col">{cell}</th>)}</tr></thead>
                  <tbody>{item.table.rows.map(row => (
                    <tr key={row[0]}><th scope="row">{row[0]}</th>{row.slice(1).map(cell => <td key={cell}>{cell}</td>)}</tr>
                  ))}</tbody>
                </table>
              )}
              {item.id === 'votes' && item.answer.slice(1).map(text => <p key={text}>{text}</p>)}
              {item.id === 'report' && (
                <button type="button" className="app-secondary-button" onClick={onOpenHelp}>Open Help</button>
              )}
            </div>
          </details>
        ))}
      </section>
    ))}
  </>
);

export default AboutPanel;
