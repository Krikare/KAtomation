"""Structured resume extraction models."""

from __future__ import annotations

from pydantic import BaseModel, Field


class ExtractedEmployment(BaseModel):
    company: str = ""
    job_title: str = ""
    start_date: str = ""
    end_date: str = ""
    currently_working: bool = False
    responsibilities: str = ""
    confidence: float = 0.0


class ExtractedEducation(BaseModel):
    institution: str = ""
    degree: str = ""
    specialization: str = ""
    start_date: str = ""
    end_date: str = ""
    graduation_year: str = ""
    cgpa: str = ""
    confidence: float = 0.0


class ExtractedProject(BaseModel):
    name: str = ""
    description: str = ""
    technologies: list[str] = Field(default_factory=list)


class ParsedResume(BaseModel):
    cv_id: str = ""
    filename: str = ""
    full_name: str = ""
    first_name: str = ""
    last_name: str = ""
    email: str = ""
    phone: str = ""
    skills: list[str] = Field(default_factory=list)
    professional_summary: str = ""
    employment: list[ExtractedEmployment] = Field(default_factory=list)
    education: list[ExtractedEducation] = Field(default_factory=list)
    projects: list[ExtractedProject] = Field(default_factory=list)
    certifications: list[str] = Field(default_factory=list)
    links: dict[str, str] = Field(default_factory=dict)
    raw_text: str = ""
    parser: str = ""
    warnings: list[str] = Field(default_factory=list)
