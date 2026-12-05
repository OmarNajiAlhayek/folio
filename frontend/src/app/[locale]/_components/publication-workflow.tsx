'use client';

import * as Tabs from '@radix-ui/react-tabs';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { CONSTRUCTOR_ENTRY_POINTS_ENABLED } from '@/lib/constructor-entry-points';

const stages = [1, 2, 3, 4, 5] as const;

export function PublicationWorkflow() {
  const t = useTranslations('Home.timeline');
  const locale = useLocale();
  const format = useFormatter();
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  const [activeStage, setActiveStage] = useState('1');
  const steps = stages.map((stage) => ({
    id: String(stage),
    number: format.number(stage, {
      numberingSystem: locale === 'ar' ? 'arab' : 'latn',
    }),
    title: t(
      stage === 1 && !CONSTRUCTOR_ENTRY_POINTS_ENABLED
        ? 'step1TitleUpload'
        : `step${stage}Title`,
    ),
    description: t(
      stage === 1 && !CONSTRUCTOR_ENTRY_POINTS_ENABLED
        ? 'step1DescUpload'
        : `step${stage}Desc`,
    ),
  }));

  return (
    <section
      aria-labelledby="publication-workflow-heading"
      className="mt-10 sm:mt-12"
    >
      <h2
        id="publication-workflow-heading"
        className="font-serif text-2xl font-bold text-ink"
      >
        {t('heading')}
      </h2>
      <p className="mt-2 text-sm text-ink/75">{t('subtitle')}</p>

      <Accordion
        type="single"
        value={activeStage}
        onValueChange={setActiveStage}
        dir={dir}
        className="mt-4 sm:hidden"
      >
        {steps.map((step) => (
          <AccordionItem key={step.id} value={step.id}>
            <AccordionTrigger className="gap-3 rounded-sm text-start text-base font-semibold hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              <span className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden="true"
                  className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink/5 text-sm text-ink"
                >
                  {step.number}
                </span>
                <span>{step.title}</span>
              </span>
            </AccordionTrigger>
            <AccordionContent className="ps-11 text-sm leading-relaxed motion-reduce:!animate-none">
              {step.description}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>

      <Tabs.Root
        value={activeStage}
        onValueChange={setActiveStage}
        dir={dir}
        className="mt-5 hidden sm:block"
      >
        <Tabs.List
          aria-labelledby="publication-workflow-heading"
          className="grid grid-cols-5 gap-2"
        >
          {steps.map((step) => (
            <Tabs.Trigger
              key={step.id}
              value={step.id}
              className="flex min-w-0 flex-col items-center gap-2 rounded-xl border border-transparent px-2 py-3 text-center text-sm font-semibold text-ink hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent data-[state=active]:border-accent data-[state=active]:bg-surface"
            >
              <span
                aria-hidden="true"
                className="grid size-8 place-items-center rounded-lg bg-ink/5 text-sm"
              >
                {step.number}
              </span>
              <span>{step.title}</span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {steps.map((step) => (
          <Tabs.Content
            key={step.id}
            value={step.id}
            className="mt-3 rounded-xl border border-ink/15 bg-surface px-5 py-4 text-sm leading-relaxed text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {step.description}
          </Tabs.Content>
        ))}
      </Tabs.Root>
    </section>
  );
}
